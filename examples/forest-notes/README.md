# 林间便签

一本放在命令行里的小小巡林笔记。写下它，完成后划掉，再翻下一页。

## 用法

```bash
node src/cli.js add "把溪边的木牌重新刷漆"
node src/cli.js list
node src/cli.js done 1
```

便签保存在当前目录的 `notes.json`。每条便签有一个从 1 开始的编号。

## 测试

```bash
npm test
```

## 目录

- `src/store.js` — 便签的读取、写入与增删
- `src/cli.js` — 命令行入口
- `test/store.test.js` — 核心行为测试
