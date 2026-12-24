# CelesteTAS Atelier

收《蔚蓝》TAS 里还能省帧、[官方仓库](https://github.com/VampireFlower/CelesteTAS)还没有的地方：做成的改动，和还差一点的线索。给人和 AI 查，拿去整合。网站在 <https://celestetasatelier.vercel.app/>。

**这里的改动有 AI 参与，按社区约定请不要提交到人类 TAS 仓库。**

代码仓库是公开的，只放代码。清单、按键、说明和路线都在网站的数据库里，测试用的房间和按键是编的。

## 网站上有什么

- **优化点**：点开一处，能看两条路线从哪一帧开始不一样，按键可以直接复制，改好的 `.tas` 可以下载。
- **各章记录**：每一章目前最快的一份，和官方版比。只算在真实游戏里从头跑到尾、计时对得上的。
- **提交**：登录以后能交改好的 `.tas`，或者只交一条线索，查过才公开。用户名加密码，或者用 Discord 登录。
- **归档**：旧版网站的内容，只能看，能整章下载。
- **给 AI**：页面上看得到的，都有一份同样内容的 JSON。

## 本地开发

Node.js 24 和 npm，用普通用户身份运行。不需要游戏，也不需要云端账号。

```sh
npm ci
npm run demo    # 编出来的一套内容，点着玩，退出就没了
```

打开 `http://127.0.0.1:5173`。登录页里有几个示例身份，只在自己电脑上有，别把开发服务暴露到公网。

| 命令                                       | 用途                                                                                     |
| ------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `npm run dev`                              | 显示这台电脑上的库里有的内容。新库是空的，先同步，或者放一份备份进去，见 [NEXT](NEXT.md) |
| `npm run dev -- old`                       | 打开已经关闭的旧版，查旧代码用                                                           |
| `npm run build`                            | 类型检查和构建                                                                           |
| `npm test`                                 | 规则、接口、权限、同步、备份和恢复                                                       |
| `npm run e2e`                              | 在浏览器里走一遍，先 `npm run build`。`BROWSER=firefox` 或 `webkit` 换别的浏览器         |
| `npm run e2e:old`                          | 旧版的页面                                                                               |
| `npm run bench`                            | 重新测量旧接口的数据库占用和响应时间，会改写 `BENCHMARK.json`                            |
| `npm run atelier -- demo-dry-run examples` | 在隔离库预演旧版的合成导入包                                                             |

浏览器测试在 Windows 上用 Chrome，别的系统先执行 `npx playwright install chromium`。本地数据和截图在 `.local/`，不进版本控制。

## 给程序用

读不用账号，也不用密钥。先读 [`/join.zh.txt`](https://celestetasatelier.vercel.app/join.zh.txt)，每个地址收什么、答什么在 `/openapi.json`。[示例](scripts/agent-example.mjs)取一处做成的改动，下载文件，核对 SHA-256：

```sh
node scripts/agent-example.mjs
```

要让程序替你交东西，登录以后在账号页建一个令牌给它。令牌只能交，看不到别的，也审不了稿。

## 旧版

旧版围着"机会"和"变体"做，2026 年 12 月关闭：网址都到新版首页，接口 `/api/v1` 答 410。它的内容在归档里，表和代码都留着。需求规格、验收台账、导入手册和容量报告说的都是旧版。

## 参与

- [网站怎么运转](NEXT.md)：代码在哪，怎么同步、备份、审稿、上线和退回
- [贡献指南](CONTRIBUTING.md)：代码结构、隐私检查与回归要求
- 旧版：[需求规格](CelesteTAS-Atelier-SRS.md)、[验收台账](ACCEPTANCE.md)、[导入手册](IMPORT.md)、[容量报告](BENCHMARK.json)
