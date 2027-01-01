import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { GroupChatReport, ProjectBundle, SchedulingReport, UsageReport } from '../shared/types';

test('真实消息和工具链路涵盖计划确认、直接派工、同事答复、修复复验和最终交付', {timeout:100_000}, async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(),'oah-flow-'));
  const repo = path.join(home,'repo');
  fs.mkdirSync(repo);
  const git = (...args: string[]) => execFileSync('git',args,{cwd:repo,encoding:'utf8',windowsHide:true}).trim();
  git('init','-b','main');
  git('-c','user.name=Test','-c','user.email=test@test.local','commit','--allow-empty','-m','start');
  const initial = git('rev-parse','HEAD');
  const listener = createServer().listen(0,'127.0.0.1');
  await once(listener,'listening');
  const port = (listener.address() as {port:number}).port;
  listener.close();
  await once(listener,'close');
  const windows = process.platform === 'win32';
  const command = path.join(home,windows ? 'fake.cmd' : 'fake');
  const fixture = path.resolve(import.meta.dirname,'fixtures/chat-runtime.mjs');
  fs.writeFileSync(command,(windows ? '@' : '#!/bin/sh\nexec ') + `"${process.execPath}" "${fixture}"\n`, {mode:0o755});
  const server = spawn(process.execPath,['--import','tsx','server/index.ts'],{
    windowsHide:true,
    env: {...process.env,OAH_DATA_DIR:path.join(home,'data'),OAH_PORT:String(port),OAH_SEED_DEMO:'0',OAH_BACKUP_AUTO:'0',
      OAH_DSH_COMMAND:command,OAH_DSH_PERMISSION_MODE:'read-only', OAH_SCHEDULER_INTERVAL_MS:'1000'},
  });
  let logs = '';
  server.stderr.on('data',buf=>logs+=buf);
  t.after(async()=>{
    if (server.exitCode === null) { const closed = once(server,'exit'); server.kill(); await closed; }
    fs.rmSync(home,{recursive:true,force:true,maxRetries:4});
  });
  const base = 'http://127.0.0.1:' + port + '/api';
  async function api(url:string,body?:unknown,status?:number,method=body?'POST':'GET') {
    const res = await fetch(base+url,{method,headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    const data = await res.json();
    assert.ok(status ? res.status === status : res.ok, url+' '+res.status+' '+JSON.stringify(data));
    return data;
  }
  for (let i=0;i<80;i++) {
    try { await api('/health'); break; } catch { await delay(100); }
  }
  const project = await api('/projects',{name:'test',repoPath:repo});
  const room = '/projects/'+project.id;
  for (const [roleId,name] of [['goose','lead'],['beaver','dev'],['woodpecker','qa']]) {
    await api(room+'/agents',{roleId,name,runtime:'dsh'});
  }
  const chat = ():Promise<GroupChatReport> => api(room+'/group-chat');
  const board = ():Promise<ProjectBundle> => api(room);
  const plans = ():Promise<SchedulingReport> => api(room+'/scheduling');
  const send = (body:string,requestId?:string) => api(room+'/messages',{body,requestId});
  async function until(check:(r:GroupChatReport)=>boolean) {
    const end = Date.now()+35000;
    let r:GroupChatReport;
    do {
      await delay(150);
      r=await chat();
      if(check(r)) return r;
      if(r.messages.some(m=>m.authorType==='system' && /未完成/.test(m.body))) break;
    } while(Date.now()<end);
    assert.fail(JSON.stringify({messages:r.messages.map(m=>m.body),tasks:(await board()).tasks.map(t=>[t.code,t.status,t.latestRun?.error]),logs}));
  }
  const first=await send('实现需求','request-1');
  assert.equal((await send('实现需求','request-1')).message.id,first.message.id);
  const delivered = await until(r=>r.workOrders.some(o=>o.status==='delivered'));
  const order = delivered.workOrders[0];
  const deliverySnapshot = delivered.messages.find(m=>m.kind==='delivery')?.executionSnapshot;
  assert.ok(deliverySnapshot, 'the delivered work-order card carries the chat turn execution snapshot');
  assert.equal(deliverySnapshot.profile.id, null, 'agents without a reusable profile are still snapshotted');
  assert.equal(deliverySnapshot.profile.adapterId, 'dsh');
  assert.equal(deliverySnapshot.profile.effectiveModel, 'deepseek-flash');
  assert.equal(deliverySnapshot.permissions.roleId, 'goose');
  assert.deepEqual(deliverySnapshot.permissions.allowedTools, [], 'delivery summary turns are restricted to read-only with no tools');
  assert.equal(deliverySnapshot.permissions.sandboxMode, 'read-only');
  assert.match(deliverySnapshot.permissions.adapterPolicy, /permission=read-only/);
  const tasks = (await board()).tasks;
  assert.equal(tasks.length,3);
  assert.ok(tasks.every(t=>t.workOrderId===order.id && t.status==='done'));
  assert.equal(tasks.find(t=>t.code==='T-002')?.runCount,2);
  assert.equal(delivered.messages.filter(m=>m.kind==='delivery').length,1);
  assert.ok(delivered.messages.some(m=>m.kind==='delivery' && m.body.includes('最终汇总')));
  const question = delivered.messages.find(m=>m.body.includes('采用什么格式'));
  assert.ok(question && delivered.messages.some(m=>m.replyToMessageId===question.id && m.body==='使用本地文本'));
  assert.equal(git('rev-parse','HEAD'),initial);
  const pathToOrder='/work-orders/'+order.id;
  await api(pathToOrder+'/return',{messageId:order.deliveryMessageId,feedback:'完善文档'});
  const revised = await until(r=>r.workOrders[0]?.status==='delivered' && r.workOrders[0].deliveryMessageId!==order.deliveryMessageId);
  assert.equal(revised.workOrders.length,1);
  assert.equal(revised.workOrders[0].taskIds.length,5);
  assert.ok((await board()).tasks.some(t=>t.code==='T-005' && t.latestRun?.summary.includes('已检查新文档')));
  await api(pathToOrder+'/accept',{messageId:order.deliveryMessageId},409);
  await api(pathToOrder+'/accept',{messageId:revised.workOrders[0].deliveryMessageId});
  assert.equal(git('show','main:result.txt'),'fixed');
  await api(room+'/messages',{body:'请先提案',planOnly:true});
  await until(r=>!r.coordinatorReplying && r.messages.some(m=>!!m.draftId));
  const draft = (await plans()).planDrafts[0];
  await send('可以，就按照这个开发。');
  await api('/plan-drafts/'+draft.id+'/approve',{});
  await until(r=>r.workOrders.length===2 && r.workOrders.some(o=>o.status==='delivered'));
  assert.equal((await board()).tasks.length,6);
  await api(room+'/messages',{body:'请先提案',planOnly:true});
  const next = await until(r => !r.coordinatorReplying && r.messages.some(m => m.authorType === 'agent' && m.draftId && m.draftId !== draft.id));
  assert.equal(next.workOrders.length, 2);
  await send('按照你推荐的执行开发。');
  await until(r => r.workOrders.length === 3 && r.workOrders.filter(o => o.status === 'delivered').length === 2);
  assert.equal((await board()).tasks.length, 7);
  const long = '文'.repeat(1400)+'特定结尾';
  const a = await send(long);
  const b = await send('第二个问题');
  const replies = await until(r=>!r.coordinatorReplying && r.messages.some(m=>m.replyToMessageId===b.message.id));
  assert.ok(replies.messages.some(m=>m.replyToMessageId===a.message.id && m.body.endsWith('特定结尾')));
  const usage:UsageReport=await api(room+'/usage');
  assert.ok(usage.totals.runs>10);
  assert.equal(usage.totals.totalTokens,usage.totals.runs*42);
  await api(room+'/budget',{budgetRuns:usage.totals.runs},200,'PATCH');
  await send('预算到达后');
  await until(r=>r.messages.some(m=>m.body.includes('已到预算')));
  assert.equal((await api(room+'/usage')).totals.runs,usage.totals.runs);
});
