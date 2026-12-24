# 新版（/next）

新版收"一处优化点"：做成的改动和还差一点的线索。试用期间放在 `/next`。登录以后能交 `.tas` 和线索，审核员看过才公开；总开关关着的时候只能看。旧首页、旧接口和旧的 16 张表都不受影响。

仓库是公开的，**只放代码**。清单、按键、说明、线索和路线都在数据库里，测试用的房间和按键是编的。

## 代码在哪

| 路径                                                | 职责                                                                                                                                  |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `next/`                                             | 页面。`app.ts` 是各页，`compare.ts` 画两条路线，`lead.ts` 算谁早几帧，`core.ts` 是页面、服务端和同步命令共用的规则，`art/` 是顶上的山 |
| `next/account.ts`、`next/send.ts`、`next/review.ts` | 登录和账号，提交，我交的和审核                                                                                                        |
| `next/desk.ts`                                      | 交稿和审稿的约定：每个地址收什么、答什么，各项上限，什么样的行不收                                                                    |
| `server/next.ts`、`server/next-view.ts`             | 只读接口 `/api/next/`，只按需查新表，不经过 `server/store.ts`                                                                         |
| `server/next-official.ts`                           | 官方仓库的历史，以及每小时最多一次的检查                                                                                              |
| `server/next-desk.ts`                               | 交稿和审稿的接口，谁能看、谁能做什么都在这里查。登录用旧站的账号，`server/session.ts` 是两边共用的                                    |
| `server/next-check.ts`、`server/next-diff.ts`       | 交来的文件在服务端从头查一遍；一份文件改了哪几行                                                                                      |
| `scripts/next.ts`                                   | 同步命令。`next-build.ts` 算出每一行，`next-sync.ts` 和库里比、写进去                                                                 |
| `scripts/next-online.ts`                            | 线上库的账号和备份                                                                                                                    |
| `scripts/next-copy.ts`                              | 从线上库只取这里没有的行，备份、同步和搬家都用它                                                                                      |
| `scripts/move.ts`、`scripts/next-move.ts`           | 搬到另一家的空库：双击打开的窗口，和它做的事                                                                                          |
| `scripts/next-desk.ts`                              | 别人交来的东西：总开关、给实机测试的文件、过没过                                                                                      |
| `server/sim.ts`、`server/sim-input.ts`              | 用模拟器跑一份 `.tas`，说它死没死、放没放到结尾、计时对不对；把 `.tas` 换成逐帧按键。只在自己电脑上用                                 |
| `scripts/next-sim.ts`、`scripts/sim-compare.ts`     | 跑模拟器的命令；换算和 Python 版逐帧比                                                                                                |
| `migrations/002-next.sql`                           | 新表，在 `atelier_next` 里，可以重复执行                                                                                              |
| `migrations/003-desk.sql`                           | 别人交来的东西和总开关，在 `atelier_desk` 里，可以重复执行                                                                            |

官方的 `.tas` 不存进库，只存提交号、日期、作者、帧数和每间房按键的指纹。页面要看原文时，服务端按提交号从 GitHub 现取。

时间在接口里都是 UTC，页面按看的人的时区显示（`next/time.ts`）。条目和收录版只记上传时间，从 `syncs` 表算出来：每次真写，那里记一行，写着什么时候、谁传的、带来了什么。“更新记录”一页就是这张表。

"目前最快"每次现算，不存标记。官方版更新以后，条目上的"底稿变了""官方已有"也是现算的。清单里写明"官方已有"和提交号的，以清单为准。

## 同步

清单文件夹由维护最快集的人准备，里面是 `fastest.json`、整套 `.tas`、`single/`、`routes/` 和说明汇总。清单里没有的东西（线索、署名、几处说明、官方历史）放在 `.local/next/`，不进仓库。

```sh
npm run next -- sync <清单文件夹>            # 只列出会新增、会改哪几条
npm run next -- sync <清单文件夹> --write    # 看过没问题，真写
```

- 默认写这台电脑上的库。写线上库要加 `--online`，见下一节。
- 同一份跑两遍，第二遍什么都不会多出来。清单里没有了的先留着，加 `--remove` 才删。
- 文件的 SHA-256、计时、每处改动拼回整章、逐帧路线的帧数，有一样对不上就不写，并说明是哪一处。
- 收录版没过实机的不放。
- 按键变了也认得是同一处，网址不变：先比按键，再比房间和第几处，再比房间和帧数，最后看是不是原来那处多带了几间、省得更多。像两处的，哪处都不认，当新的。
- `extra.json` 里的 `uploader` 是上传者，写进更新记录。
- 线索做成了，在 `extra.json` 那一条里写 `"done_by": "做成的那一处的编号"`。页面上写“已做成，见某某”，不再算在线索里，网址还在。
- 说明里有几个词网站另有写法，同步时自动换，比如“照搬”写成“接续官方版”，见 `scripts/next-build.ts` 的 `WORDS`。
- 新库第一次同步要有 `.local/next/official.json`：`npm run next -- history <官方仓库的本地副本>`。以后由网站自己更新。

## 写线上库

旧表只读，只写新表。账号只建一次，备份每次写之前都做，别人交来的东西也在里面：

```sh
npm run next -- account <Supabase 项目编号> <地区>    # 生成一段 SQL，贴进 Supabase 的 SQL Editor 跑一次
npm run next -- backup                                # 备份旧表和新表，在本地空库里恢复一次，和线上比每一行的指纹
npm run next -- sync <清单文件夹> --online            # 只列出会改什么
npm run next -- sync <清单文件夹> --online --write    # 真写
```

- 账号叫 `atelier_sync`，旧表只能读，新表能写，改不了表结构。别人交来的东西它能读、能拨总开关、能挪状态，加不了，删不了，也改不了别人写的字。密码是随机的，只存在 `.local/next/online.json`，不显示，也不在 SQL 里。密码露出去了，加 `--new` 再跑一次 `account`，把新的 SQL 贴一遍。以前生成的那段别再贴，里面没有 `atelier_desk` 的权限。
- 备份在 `.local/backup/`，里面有真实用户编号和没公开的稿件，后来撤回的也还在，只留在自己电脑上。
- 从线上库读出来的，Supabase 免费档一个月只给 5 GB，所以读过的不再读。`backup` 先把 `.local/backup/` 里最新的一份放进本地空库，两边各算每一行的指纹，只取这里没有的行；什么都没变只取几 KB。每一份照样是全的，单独就能恢复。最新那份坏了就用再前一份，一份都没有才整个取。`sync --online` 把长的几张表记在 `.local/next/seen/`，只取变了的行，最后一行说一共取了多少。
- 要回到写之前：`npm run next -- restore .local/backup/<那一份> --online`，加 `--write` 才真换。只换新表，旧表和别人交来的东西不动。
- 不要这个账号了，在 SQL Editor 跑 `grant atelier_sync to current_user; drop owned by atelier_sync; drop role atelier_sync;`。网站不用它，不受影响。

## 搬到另一家的库

任意一家的 PostgreSQL 都行，要 15 或者更新，要一个空的库。先停站，再做一份带登录凭证的备份：

```sh
npm run next -- backup --tokens
```

然后让有密码的人开 `npx tsx scripts/move.ts`（做成双击就能开的文件给他）。他复制连接串，下载证书，剩下的它自己做：

- 建表，建 `atelier_sync` 账号，放进账号、登录凭证、新版的表和别人交来的东西，再逐表核对。旧版的改法、机会、事件这些不搬，表照样建，里面是空的，内容在备份里。
- 全在一个事务里，断了就等于没做，再开一次就行。库里已经有别的东西就停下，不会盖掉。搬好以后再开一次，只核对。
- 连接串存在 `.local/next/db.json`，证书存在 `ca.pem`，同步和备份用的账号换成新库的，原来那份挪到 `online-old.json`。过程记在 `move.log`，里面没有密码。前面那三个文件不要打开。
- 最后剪贴板里是要填进 Vercel 的 `DATABASE_URL` 的值。

证书是那家自己签的话，把 `ca.pem` 的内容写进 `server/ca.ts`，网站才连得上。证书不是秘密。连接串里带着 `sslmode` 就会核对证书，不会因为证书不对就算了。

## 线上库没了，从备份重来

一条命令把一份备份整个放进全新的空库，表也一起建好。把站搬到别的项目也是这样做：

1. 在 Supabase 建一个新项目，先别让网站连上去。
2. 把新库的连接串放进环境变量 `DATABASE_URL`，跑下面两条。库里已经有东西的话不会动它。

   ```sh
   npm run next -- restore .local/backup/<那一份> --empty-db            # 只说会做什么
   npm run next -- restore .local/backup/<那一份> --empty-db --write    # 真放
   ```

3. 去掉 `DATABASE_URL`，不然后面的命令还是用它连。再跑 `account <新项目编号> <地区>`，把 SQL 贴过去跑一次，以后同步和备份就用新库。
4. 把 Vercel 里的 `DATABASE_URL` 换成新库的，重新部署。
5. 照上一节同步一次，补上那份备份以后的改动。

- 旧站、新站、别人交来的东西和总开关都回到备份那一刻。登录凭证不在备份里，所有人要重新登录。
- 连接串里有密码，别贴到任何地方。
- `backup` 每次在本地空库里恢复，走的就是这条路。

## 别人交来的东西

审稿在网页上，旧站的管理员就是审核员，自己交的要别人审。剩下的用命令。和上面一样：不加 `--write` 只列出会做什么，线上的要加 `--online`。`sync` 不碰这些。

```sh
npm run next -- desk                       # 总开关在哪一档，各状态各有几条
npm run next -- desk off|paused|open       # 拨总开关
npm run next -- waiting <空文件夹>         # 导出进了列表、待实机的文件
npm run next -- played <编号>…             # 实机从头跑到尾了
npm run next -- failed <编号> "<原因>"     # 实机没过，退回去，原因交的人看得到
npm run next -- restore <备份> --desk      # 换成那份备份里的样子，只能用在这台电脑上的库
```

- `off` 和没有交稿的时候一样，`paused` 能登录能看、不收新的，`open` 都开。
- `waiting` 每份文件一个文件夹，外加 `清单.json` 和 `清单.txt`。这条不改库，不用加 `--write`。
- 标之前对一下列出来的 SHA-256，和跑过的那份要一样。编号有一个不对，就一条都不标。
- 标过实机验过的，能并进收录版：把它拼进整章，在 `fastest.json` 那一处里多写一行 `"编号": "<编号>"`，再同步。不会另建一条，列表里还是他交的那条，署名、说明和网址都不变，各章记录和更新记录算上它。说明汇总里不用写。
- 并进去以后他又撤回的，下一次同步会停下来，说交来的里没有它。这时把整章里的这一处也拿掉。

## 模拟器

用来自动跑别人交来的 `.tas`，只在自己电脑上跑，还没有接到交稿上。模拟器、地图和起点不在仓库里，网站上也没有。

`.local/next/sim.json` 写着它们在哪里：版本名、程序和旁边的文件、地图和起点两个文件夹、对照用的官方提交、每章从哪个起点的第几行接、用哪个 Docker 镜像跑。

```sh
npm run next -- sim refer <官方仓库副本>              # 把官方版跑一遍，记下对照
npm run next -- sim judge <官方仓库副本> <文件>…      # 试几份文件
npx tsx scripts/sim-compare.ts <Finder 副本> <官方仓库副本> <文件夹>…    # 换算和 Python 版比，一帧不差才算过
```

- 官方版更新以后，对照不用马上重做：只有没法重放的那几段（片头、出图再进）改了才要。

## 撤下来

- 只停收稿：`npm run next -- desk off --online --write`。登录、提交、审核和别人交来的条目一起收起来，页面回到只能看。东西都还在库里，再开就回来。
- 整个新版：回退合并 `/next` 的提交，页面和接口就没了，旧站不变。
- 新表留着不碍事。真要清掉，先备份，再执行 `drop schema atelier_desk cascade` 和 `drop schema atelier_next cascade`。旧数据在另一个 schema 里，不受影响。
