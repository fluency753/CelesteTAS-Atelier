// What the server says about something it does not take, in English. On the left the Chinese as it stands in the code,
// with {} for a value. next-words.ts finds the English of a finished sentence with it, also of one that was stored: the
// first that fits is taken.
import type { Words } from '../next/fill.js'

export default {
  /* ---------- pieces of sentences ---------- */
  收录版: 'the Atelier version',
  官方版: 'the official version',
  开头: 'opening',
  '{} 小时': '{1|hour}',
  '{} 分钟': '{1|minute}',

  /* ---------- next-check.ts ---------- */
  '文件太大了，最多 {} KB。官方最长的一份也就 36 KB。':
    'The file is too large, at most {1} KB. Even the longest official file has only 36 KB.',
  '行数太多了，最多 {} 行。': 'Too many lines, at most {1}.',
  'Repeat 展开以后太长了，不像一章的 TAS。':
    'With every Repeat written out it is too long for the TAS of a chapter.',
  'Read 太多了，不像一章的 TAS。': 'Too many Read commands for the TAS of a chapter.',
  '看不出是哪一份，可能是 {}。在 chapter 里写明再交。':
    'Cannot tell which file this is. It could be {1}. Say so in "chapter" and submit again.',
  '认不出是哪一份。要交整份 .tas，里面得有 #lvl_ 开头的房间标记。':
    'Cannot tell which file this is. The whole .tas is needed, with room labels that start with #lvl_.',
  '官方仓库这会儿连不上，过几分钟再交。':
    'The official repository cannot be reached right now. Submit again in a few minutes.',
  '和 {} 的哪一版官方文件都差太多，认不出是在哪一版上改的。':
    'It differs too much from every official version of {1}, so there is no telling which one was changed.',
  '比{}多出 {} 行，多得不像只改了一处。':
    'It has {2|more line} than {1}, too many for a change in one place.',
  '房间和{}对不上：{}。{}': 'The rooms do not match {1}: {2}. {3}',
  '要附整份文件，没做完的那几间留着原来的按键。':
    'Attach the whole file, and leave the rooms that are not done as they were.',
  '要交整份文件；要是走的房间真的不一样，先交一条线索说清楚。':
    'The whole file is needed. If it really goes through other rooms, submit a lead first and explain.',
  '走房间的先后和{}不一样。{}': 'The rooms come in another order than in {1}. {2}',
  '只写线索，先别附文件。': 'Write the lead without a file for now.',
  '先交一条线索说清楚。': 'Submit a lead first and explain.',
  '按键和 {} 的官方版一样，一间都没改。':
    'The inputs are the same as in the official version of {1}, not one room is changed.',
  '和收录版一模一样，里面的改动都已经收过了。':
    'It is the same as the Atelier version. Everything changed in it is here already.',
  '改了 {} 间，最多 {} 间。一份只收一处，改了几处就分几份交。':
    'It changes {1|room}, at most {2}. One file takes one improvement. Several improvements go into several files.',
  '一共换了 {} 行，最多 {} 行。一份只收一处，改了几处就分几份交。':
    'It replaces {1|line}, at most {2}. One file takes one improvement. Several improvements go into several files.',
  '{} 是无冲的，{} 里按了冲刺键，官方版这里没有。':
    '{1} is dashless. A dash is pressed in {2}, and the official version has none there.',
  '你改的那一版官方文件没写计时，比不出省了几帧。搬到现在的官方版上再交。':
    'The official version you changed has no timing, so there is no way to tell how many frames this saves. Move your changes to the current one and submit again.',
  '官方的 {} 没写计时，比不出省了几帧。先交一条线索，说清楚怎么省的。':
    'The official {1} has no timing, so there is no way to tell how many frames this saves. Submit a lead first and explain how it saves time.',
  '文件里没有 {} 那一行。在 CelesteTAS 里从头跑到尾一遍，它会自己写上，再来交。':
    'The file has no {1} line. Play it in CelesteTAS from start to end once and it writes that by itself, then submit again.',
  '{} 那一行里，时间和帧数对不上。在 CelesteTAS 里重新跑一遍，让它自己写。':
    'In the {1} line the time and the frames do not match. Play it in CelesteTAS once more so that it writes the line itself.',
  '没有省帧：你这份 {} 帧，改自的{} {} 帧。要是其实省了，在 CelesteTAS 里从头跑一遍，让 {} 那一行更新。':
    'No frames saved: yours has {1|frame}, and {2} it was made on has {3}. If it does save time, play it in CelesteTAS from the start once, so that the {4} line is updated.',
  '计时少了 {} 帧，多半是 {} 那一行不对。在 CelesteTAS 里重新跑一遍。':
    'The time is {1|frame} shorter. Most likely the {2} line is wrong. Play it in CelesteTAS once more.',
  '官方版已经是这样按的了，不用再交。':
    'The official version plays it this way already. No need to submit it.',
  '{} 官方后来也改过。先把你的改动搬到现在的官方版上，再交。':
    'The official version changed {1} since. Move your changes to the current one first, then submit again.',
  '这处已经收过了，按键一模一样。': 'This is here already, with the very same inputs.',
  有看不见的字符: ' has invisible characters',
  '太长，一行最多 {} 个字': ' is too long, at most {1} characters',
  是断点: ' is a breakpoint',
  '{}。这样的行不收，删掉再交。只收按键、注释和你改的那一版官方文件里有的指令。':
    'Not accepted: {1}. Delete such lines and submit again. Only inputs, comments and commands of the official file you changed are accepted.',
  '没法把你的改动对到{}的行上。在{}上只改要改的那几行，再交。':
    'Your changes cannot be matched to the lines of {1}. Change only the lines you need in {2}, then submit again.',
  '{} 的官方版里没有这间房：{}。': 'The official version of {1} does not have this room: {2}.',
  '整局、序章、尾声不收。整局的路线都读自别的稿子，把改动交到它读的那一份上，整局自己会跟着快。':
    'Full runs, prologue and epilogue are not taken. A full run reads its route from other files. Submit the change for the file it reads, and the run gets faster with it.',

  /* ---------- next-verdict.ts ---------- */
  模拟器读不了这份稿子的写法: 'the simulator cannot read the way this file is written',
  模拟器放到一半自己出错了: 'the simulator itself failed halfway',
  '模拟器放的时候占的内存太多，停掉了': 'it took too much memory in the simulator and was stopped',
  '模拟器放得太久，停掉了': 'it took too long in the simulator and was stopped',
  '官方版的这一份，模拟器自己也放不到底，没法比':
    'the simulator cannot play even the official one to the end, so there is nothing to compare with',
  '出图再进的地方和官方版不一样，模拟器比不了':
    'it leaves and re-enters the map in other places than the official version, which the simulator cannot compare',
  '保存并退出的次数比官方版多，社区不收这样省的帧，要管理员看':
    'it saves and quits more often than the official version. The community does not take frames saved that way, so an administrator has to look',
  '结尾那一段的按键和官方版不一样，模拟器放不了那一段，要管理员看':
    'the inputs at the end differ from the official version. The simulator cannot play that part, so an administrator has to look',
  后面的内容模拟器还放不了: 'the simulator cannot play what comes after that yet',
  网站记下来的和文件对不上: 'what the site noted down does not match the file',
  模拟器没说拿到了什么: 'the simulator did not say what was collected',
  草莓: 'strawberry',
  金草莓: 'golden strawberry',
  带翅膀的金草莓: 'winged golden strawberry',
  月莓: 'moon berry',
  磁带: 'cassette',
  水晶之心: 'crystal heart',
  宝石: 'gem',
  东西: 'something',
  '从头放到尾，没死，计时对得上': 'played from start to end, alive, with matching timing',
  计时对得上: 'with matching timing',
  '放到结尾过场，剩下的按键和官方版一样':
    'played up to the scene at the end, with the same keys left as the official file',
  死亡都在官方版也死过的房间: 'died only in rooms where the official file does too',
  '比官方版多死 {} 次{}': 'dies {1|time} more than the official file{2}',
  '，在 {}': ' in {1}',
  东西一样不少: 'with everything collected all the same',
  '死在 {}，进房后第 {} 帧': 'dies in {1}, on frame {2} of the room',
  半路死了: 'dies on the way',
  '按键放完了，没到结尾{}': 'the inputs are used up before the end{1}',
  '，停在 {}': ', in {1}',
  '文件里写的是快 {} 帧，放出来{}': 'the file says {1|frame} faster, but played it is {2}',
  '快 {} 帧': '{1|frame} faster',
  '慢 {} 帧': '{1|frame} slower',
  一样快: 'equally fast',
  '少拿了 {}': 'does not collect: {1}',
  '放得到底，': 'it plays to the end, ',
  '{}快 {} 帧；用没用大漏洞要管理员看':
    '{1}{2|frame} faster; an administrator has to see whether it uses the big glitch',
  '放到 {}，{}': 'it plays up to {1}, {2}',
  网站不收这样的文件: 'the site does not take files like this',

  /* ---------- next-desk.ts ---------- */
  录像链接: 'Video link',
  怎么省的: 'How it saves time',
  归属: 'Credit',
  还差多少: 'How far off',
  试过什么: 'What was tried',
  名字: 'Name',
  理由: 'Reason',
  原因: 'Reason',
  退回的原因: 'Reason for sending it back',
  拒绝的原因: 'Reason for refusing',
  '{}没写。': '{1} is missing.',
  '{}里有看不见的字符，重新打一遍。': '{1} has invisible characters. Type it again.',
  '{}太短了，至少 {} 个字。': '{1} is too short, at least {2} characters.',
  '{}最多 {} 个字，现在有 {} 个。': '{1} takes at most {2} characters, now there are {3}.',
  '录像链接要是 http 或 https 开头的网址。':
    'Video link has to be an address that starts with http or https.',
  '没写交的是文件还是线索。': '"kind" has to say whether this is a file or a lead.',
  '这份表单里有认不得的一栏。': 'There is a field in it that is not known here.',
  '官方仓库里没有这一份。': 'The official repository has no such file.',
  '没选是哪一份。': 'It does not say which file.',
  '没选是哪间房，最多写四间。': 'It does not say which room. At most four.',
  '没有文件。': 'There is no file.',
  '可能省几帧要写 1 到 {} 的整数，不知道就空着。':
    'The frames it may save have to be a whole number from 1 to {1}. Leave them out if you do not know.',
  '{}最多写 {} 行。': '{1} takes at most {2|line}.',
  '试过什么，中文 {} 行，英文 {} 行，要一行对一行。':
    'What was tried has {1|line} in Chinese and {2} in English. Both need the same lines.',
  '英文的“{}”（{}_en）': '“{1}” in English ({2}_en)',
  '中文的“{}”（{}）': '“{1}” in Chinese ({2})',
  '中英两种都要写，还缺{}。不会写的话，用翻译工具或者让 AI 翻一下，补上再交。':
    'It has to be written in both Chinese and English. Still missing: {1}. If you cannot write that, use a translator or have an AI translate it, then submit again.',
  '{}里没有汉字。中文写在 {}，英文写在 {}_en。':
    '{1} has no Chinese in it. Chinese goes into {2}, English into {3}_en.',
  '{}大半是汉字。中文写在 {}，英文写在 {}_en。':
    '{1} is mostly Chinese. Chinese goes into {2}, English into {3}_en.',
  '令牌不对，或者已经作废了。': 'The token is wrong or no longer works.',
  '发来的不是一份 JSON，或者里面缺东西。': 'What was sent is not JSON, or something is missing in it.',
  '发来的东西太大了。': 'What was sent is too large.',
  '没有这一条，可能已经撤了。': 'There is no such entry. It may have been taken back.',
  '要先登录。': 'Sign in first.',
  '登录以后才能交。': 'Sign in to submit.',
  '要在本站的页面上做。': 'This can only be done on the pages of this site.',
  '这个账号停用了，不能交，也不能改。': 'This account is suspended and cannot submit or change anything.',
  '这个令牌没有“提交改法”的权限。': 'This token is not allowed to submit.',
  '名字要自己在网页上改，令牌改不了。':
    'The name can only be changed on the site by yourself, not with a token.',
  '名字要 {} 到 {} 个字，只能用文字、数字、_ 和 -。':
    'A name has {1} to {2} characters, letters, digits, _ and - only.',
  '这个名字有人用了，或者太像别人的名字，换一个。':
    'This name is taken, or too much like the name of somebody else. Try another.',
  '归属里 with 前面要是一个人的名字，{} 到 {} 个字，只能用文字、数字、_ 和 -。':
    'What stands before “with” in the credit has to be the name of one person, {1} to {2} characters, letters, digits, _ and - only.',
  '“{}”和交过的“{}”太像，是同一个人就写得一样。':
    '“{1}” is too much like “{2}”, who was credited before. If it is the same person, write it the same way.',
  '已经有叫“{}”的账号，分不清是不是同一个人。是的话，先由站长写明。':
    'There is an account called “{1}”, and it may be somebody else. If it is the same person, the site owner has to say so first.',
  '代交账号只能停用和恢复。': 'The account that submits for others can only be suspended and resumed.',
  '只有管理员能看。': 'Only administrators can see this.',
  '{}，{}以后再来。': '{1}. Come back in {2}.',
  '现在暂停收稿，过一阵再来。': 'Submissions are paused. Come back later.',
  试得太勤了: 'Too many tries',
  '这个令牌不能交 {}。': 'This token cannot submit {1}.',
  '你已经交过一样的了。': 'You have submitted the same already.',
  '你有 {} 条还在等审核，先等审完一些再交。':
    'You have {1} waiting for review. Wait until some of them are done.',
  '等审核的已经堆满了，过几天再来。': 'Too much is waiting for review. Come back in a few days.',
  '一天最多交 {} 条，已经满了': 'At most {1|submission} a day, and that is used up',
  '这一份刚刚变过，刷新以后再看一遍。': 'This has just changed. Reload and look again.',
  '已经进列表了。要改的话，先撤回，再重新交。':
    'It is on the lists already. To change it, withdraw it first and submit again.',
  '已经撤回了，重新交一份。': 'It was withdrawn. Submit a new one.',
  '这一份换成 {}了，改那一份。': 'This one became {1}. Change that one.',
  '换成了别的一章或者别的一种，撤回这一份，重新交。':
    'It is for another chapter or of another kind now. Withdraw this one and submit again.',
  今天改得太多次了: 'Too many changes today',
  '要写明 rev 和 accept。': '"rev" and "accept" are needed.',
  '自己交的不能自己审，要另一位管理员来。':
    'You cannot review what you submitted. Another administrator has to.',
  '同样的按键已经收过了，退回时写上是哪一处。':
    'The same inputs are here already. When you send it back, say where.',

  /* ---------- next-account.ts, next-archive.ts ---------- */
  '令牌只能自己在网页上管。': 'Tokens can only be managed on the site by yourself.',
  '要写 {} 到 {} 天。': 'It has to be {1} to {2} days.',
  '已经有 {} 个令牌了，先撤销不用的。': 'There are {1|token} already. Revoke those you do not use.',
  '没有这个令牌。': 'There is no such token.',
  '账号要自己在网页上注销。': 'An account can only be deleted on the site by yourself.',
  '注销要确认一次。': 'Deleting an account has to be confirmed.',
  '这个号管着别的账号，不能自己注销。':
    'This account looks after other accounts and cannot be deleted by itself.',
  '密码没填。': 'No password.',
  '密码不对。': 'The password is wrong.',
  '先用 Discord 再登录一次，十分钟内回来注销。':
    'Sign in with Discord once more first, and come back within ten minutes to delete it.',
  '账号刚刚在别处改过，再试一次。': 'The account was just changed elsewhere. Try again.',
  '要自己在网页上申请。': 'This can only be asked for on the site by yourself.',
  '已经是管理员了。': 'You are an administrator already.',
  '已经有一份在等了，先等管理员看过。':
    'A request is waiting already. Wait until an administrator has seen it.',
  '没有这一页。': 'There is no such page.',
  '要写明 accept。': '"accept" is needed.',
  '没有这份申请。': 'There is no such request.',
  '自己的申请要另一位管理员来看。': 'Your own request has to be answered by another administrator.',
  '另一位管理员已经答过了，刷新再看。': 'Another administrator has answered it. Reload and look again.',
  '这个账号已经没有了。': 'This account is gone.',
  '这个账号停用了，不能同意。': 'This account is suspended, so the request cannot be granted.',
  '改别人的账号，只有站长能做。': 'Only the site owner can change the accounts of others.',
  '要写明 action 和 rev。': '"action" and "rev" are needed.',
  '自己的账号不能自己改。': 'You cannot change your own account here.',
  '站长的账号谁都动不了。': 'Nobody can change the account of a site owner.',
  '没有这个账号，或者已经并掉、注销了。': 'There is no such account, or it was merged or deleted.',
  '这个账号刚刚有人改过。刷新以后再看一遍。': 'Somebody just changed this account. Reload and look again.',
  '设管理员、取消管理员要确认一次。': 'Making or removing an administrator has to be confirmed.',
  '这个账号停用了。先恢复，再设成管理员。':
    'This account is suspended. Restore it before making it an administrator.',
  '归档还没放上来，过一阵再来。': 'The archive is not up yet. Come back later.',

  /* ---------- pieces that hold others, the outer ones first ---------- */
  '少了 {}': '{1} missing',
  '多了 {}': '{1} added',
  '{}，一共 {} 行': '{1}, {2|line} in all',
  '第 {} 行{}': 'line {1}{2}',
  '{} 等，一共 {} 样': '{1} …, {2|item} in all',
  '{} 等 {} 间': '{1} … {2|room} in all',
  '{} {} 颗': '{1} ×{2}',
  '{} 的{}': '{2} of {1}',
} as Words
