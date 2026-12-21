export interface RunDiagnosis {
  title: string;
  detail: string;
  suggestions: string[];
}

/** Turn common run errors into a short, actionable diagnosis for the keeper. */
export function diagnoseRunFailure(error: string): RunDiagnosis {
  const raw = (error || '').trim();
  const text = raw.toLowerCase();
  if (/line breaks|cmd\.exe|command line/i.test(text)) {
    return {
      title: 'Windows 命令行把参数截断了',
      detail: '这通常发生在启动 Agent 时：提示词里的换行或特殊字符没有被 Windows 外壳正确传递。',
      suggestions: ['把任务说明改写成单行后重新开工或退回修改', '在系统诊断里确认 Node 与运行方式状态；若重复出现，更新运行器后重试'],
    };
  }
  if (/write_owner|setnamedsecurityinfo|sandbox|acl|win32 5|spawn eperm|spawn eacces|eperm|eacces/i.test(text)) {
    return {
      title: 'Windows 沙箱或文件权限挡住了这一步',
      detail: '同事可能碰到了工作树权限、沙箱写入限制或子进程限制，日志里的原始错误仍然保留。',
      suggestions: ['在系统诊断里查看 WSL、Node 与运行方式状态', '需要运行测试时改用受控测试执行器（oah-test.mjs）；若任务有未提交改动，先退回修改'],
    };
  }
  if (/timed? ?out|timeout|etimedout|超时/i.test(text)) {
    return {
      title: '这一轮运行超时了',
      detail: '进程在允许的时间内没有完成，已保留的日志可以帮助判断停在哪一步。',
      suggestions: ['展开工作过程，查看最后一条工具或助手记录', '把任务拆小或补充范围后再重新开工'],
    };
  }
  if (/not logged in|unauthor|401|403|authentication|oauth|api key|登录|凭据/i.test(text)) {
    return {
      title: '运行方式可能没有登录或凭据失效',
      detail: 'Agent 没有通过模型服务的鉴权，工作树里的代码通常不是这次失败的原因。',
      suggestions: ['到「运行方式」页重新探测登录状态', '确认对应 CLI 已登录后，让同事重新开工'],
    };
  }
  if (/rate.?limit|quota|429|usage limit|余额|额度/i.test(text)) {
    return {
      title: '模型额度或频率受限',
      detail: '这次请求被限流或额度不足；任务记录和之前的交付没有被删除。',
      suggestions: ['稍后再重新开工', '查看用量账本与本月预算，确认额度是否足够'],
    };
  }
  if (/merge conflict|conflict|冲突/i.test(text)) {
    return {
      title: '合并时遇到了冲突',
      detail: '任务分支和基础分支有重叠改动，需要决定保留哪一边。',
      suggestions: ['查看任务差异，确认冲突文件', '先解决冲突或把任务退回修改，再重新验收'],
    };
  }
  if (/enoent|not found|is not recognized|找不到|不是内部或外部命令/i.test(text)) {
    return {
      title: '命令或文件似乎不存在',
      detail: '本轮引用了本机找不到的命令、路径或运行方式。',
      suggestions: ['核对任务说明里的命令与路径', '在「运行方式」页确认 CLI 已安装；修正后重新开工'],
    };
  }
  return {
    title: '这一轮进程返回了错误',
    detail: raw ? raw.replace(/\s+/g, ' ').slice(0, 240) : '进程没有返回更详细的错误信息。',
    suggestions: ['展开工作过程，查看最后一条工具或助手记录', '修正环境或任务说明后，让同事重新开工或退回修改'],
  };
}
