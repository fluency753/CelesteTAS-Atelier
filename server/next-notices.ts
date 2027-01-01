// What happened to the game itself, and a line now and then about this site. The batches and the official repository
// say nothing of it, so it is written down here by hand, in both languages, the newest first. No Chinese commas: the
// page has none.
import type { Notice } from '../next/api.js'

const BETA = 'v1.5.0.0 beta'
export const NOTICES: Notice[] = [
  {
    at: '2027-01-01T10:17:00Z',
    kind: 'words',
    say: ['修改了 103 条优化的说明'],
    say_en: ['Rewrote the explanations of 103 optimizations'],
  },
  {
    at: '2026-12-31T01:28:00Z',
    kind: 'breaks',
    version: BETA,
    say: [
      '只在 v1.5.0.0 beta 里断, v1.4.0.0 照常能放',
      '在模拟器里照 beta 的更新顺序放了 85 份, 断在下面四间',
      '整局没试, 用到这几间的多半也会断',
    ],
    say_en: [
      'Only in v1.5.0.0 beta. Everything still plays in v1.4.0.0',
      'Found by playing 85 files in the simulator with the update order of the beta. These four rooms break',
      'Full game runs were not tried. Those that play these rooms will most likely break too',
    ],
    rooms: [
      {
        chapter: '7A',
        room: 'g-01',
        files: ['7A', '7AG', '7HC', '7S', '7SHC', '7SHCG'],
        say: '风改在人之后更新, 人低 0.33 像素, 撞刺',
        say_en: 'Wind updates after Madeline, she is 0.33 px lower and hits the spikes',
      },
      {
        chapter: '9',
        room: 'b-03',
        files: ['9', '9S'],
        say: '晚 1 帧踩到河豚, 低 2.3 像素, 撞圆刺',
        say_en: 'Bounces off the puffer 1 frame later, 2.3 px lower, and hits a spinner',
      },
      {
        chapter: '2A',
        room: 'd9',
        files: ['2HC', '2SHC', '2SHCG'],
        say: '磁带过场早 1 帧开始, 人差 0.5 像素, 冲不进上面那间',
        say_en: 'The cassette cutscene starts 1 frame earlier, she is 0.5 px off and misses the room above',
      },
      {
        chapter: '8A',
        room: 'd-11',
        files: ['8AC', '8SCG'],
        ours: true,
        say: '碰到磁带的同一帧死掉, 也跳不过过场了',
        say_en: 'Dying on the frame of the cassette no longer skips the cutscene',
      },
    ],
  },
  {
    at: '2026-12-31T00:09:00Z',
    kind: 'game',
    version: BETA,
    url: 'https://www.celestegame.com/changelog.html',
    say: [
      '1.5 的第一个测试版. 这里的计时和实机验证仍然都照 v1.4.0.0',
      '和 TAS 有关的: 风, 磁带, 河豚, Badeline Boss 现在总在人之后更新',
      '底层换成 .NET 10, SDL3, FMOD 2.x, 64 位',
      '3B 里藏了 Celeste Classic 2',
    ],
    say_en: [
      'The first beta of 1.5. All times and checks here are still for v1.4.0.0',
      'What matters for TASes: wind, cassettes, puffers and the Badeline boss now always update after Madeline',
      'Moved to .NET 10, SDL3, FMOD 2.x and 64-bit',
      'Celeste Classic 2 is hidden in 3B',
    ],
  },
]
