// Deterministic model double. Use the same stdin, stdout, Git worktrees and CLI as a real run.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const prompt = fs.readFileSync(0,'utf8');
const cli = fileURLToPath(new URL('../../bin/oah-agent.mjs', import.meta.url));
function tool(command, args=[], body) {
  return execFileSync(process.execPath,[cli, command, ...args],{
    encoding:'utf8', windowsHide:true, input:body ? JSON.stringify(body) : '', timeout:20000,
  });
}
let text;
if (prompt.startsWith('# 林地 · 群聊协调')) {
  const request = prompt.split('【本轮唯一请求，完整原文】\n')[1].split('\n')[0];
  if (request === '请先提案') {
    assert.ok(prompt.includes('用户选择了先看计划'));
    tool('propose-plan',[],{title:'校对计划',tasks:[{title:'校对文档',assignee:'dev'}]});
    text = '已提交计划，请确认。';
  } else if (request === '实现需求') {
    tool('create-tasks',[],{tasks:[
      {key:'dev',title:'实现功能',assignee:'dev'},
      {key:'check',title:'回归测试',assignee:'qa',dependsOn:['dev']},
    ]});
    text = '已分工。';
  } else if (request.startsWith('最终交付退回返工')) {
    tool('create-tasks',[],{tasks:[{title:'完善文档',assignee:'dev'}]});
    text='已安排返工。';
  } else text = '答复 ' + request.slice(-50);
} else if (prompt.startsWith('# 林地 · 群委托内审')) {
  const code = prompt.match(/【待内审子任务】(T-\d+)/)[1];
  if (prompt.includes('【最近一轮交付摘要】\n交付结论：需修改')) {
    text='需修改：修复缺陷';
  } else {
    tool('accept-task',[code]);
    text='通过';
  }
} else if (prompt.startsWith('# 林地 · 最终交付')) {
  assert.ok(!process.env.OAH_AGENT_BADGE);
  text = '最终汇总，运行入口在 result.txt，已复验。';
} else if (prompt.startsWith('# 林地 · 群内协作')) {
  assert.ok(!process.env.OAH_AGENT_BADGE);
  text='使用本地文本';
} else if (prompt.includes('【任务 T-001】实现功能')) {
  tool('send-message',['开始实现']);
  const answer = tool('ask-agent',['qa','采用什么格式？']);
  assert.match(answer,/使用本地文本/);
  fs.writeFileSync('result.txt','initial');
  tool('handoff',['qa','请验证 result.txt']);
  // The handoff must reach QA even after other progress messages arrive.
  for (let i = 0; i < 8; i++) tool('send-message',['步骤 ' + i]);
  text='实现 result.txt';
} else if (prompt.includes('【任务 T-002】回归测试')) {
  assert.match(prompt,/【前置任务交接】[\s\S]+请验证 result.txt[\s\S]+【群内协作】/);
  fs.writeFileSync('test-log.txt','run');
  text='交付结论：需修改\n修复缺陷';
} else if (prompt.includes('【任务 T-003】修复')) {
  fs.writeFileSync('result.txt','fixed');
  text='修复完成';
} else if (prompt.includes('你仍在处理任务 T-002')) {
  assert.equal(fs.readFileSync('result.txt','utf8'),'fixed');
  assert.equal(fs.readFileSync('test-log.txt','utf8'),'run');
  text='交付结论：通过\n已在修复版本复验';
} else if (prompt.includes('【任务 T-004】完善文档')) {
  fs.writeFileSync('README.md','usage');
  text='文档已完善';
} else if (prompt.includes('【任务 T-005】复验')) {
  assert.equal(fs.readFileSync('README.md','utf8'),'usage');
  text='交付结论：通过\n已检查新文档';
} else text='文档已检查';
console.log(JSON.stringify({type:'status',phase:'step_end',usage:{inputTokens:31,outputTokens:11}}));
console.log(JSON.stringify({type:'final',reason:{kind:'completed'},text,sessionId:'test-session'}));
