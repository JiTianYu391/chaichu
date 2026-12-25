import { v3 } from '../core/math';
import type { ItemDef, LevelDef } from './index';
import { blastFurnace, coolingTower, portCrane, silos, tankFarm, windTurbine } from './industry';
import { reactor } from './reactor';
import { burntWorks, quakeBlock } from './ruins';
import { supertall, towerCrane, twins, unfinished } from './skyline';
import { cableBridge, dam, dome, tvTower, viaduct } from './spans';

/** 舅舅的笔记：每张合同藏着一页 */
const page = (n: number, level: string, x: number, z: number, hint: string, text: string, y = 0.25): ItemDef =>
  ({ id: `${level}-page`, name: `笔记第 ${n} 页`, value: 400 + n * 60, pos: v3(x, y, z), clue: true, hint, text });

export const SKYLINE: LevelDef[] = [
  {
    id: 'unfinished', name: '锦绣天成烂尾楼', tag: '烂尾楼', client: '临汐市住建局', theme: 'city', time: 'noon', radius: 29,
    brief: '开发商跑了八年，十层框架光秃秃立在风里，业主天天来拍照。东边那栋样板间还要当接待站用，别碰。',
    tip: '框架楼没有墙帮忙，重量全在柱子上。断掉底层中间一排，两边的梁会把剩下的柱子拽过来。',
    build: unfinished, fee: 30000, scrap: 0.25, alarm: 180, lateFee: 90, neighborCost: 18000,
    goals: [{ type: 'demolish', min: 0.85, text: '拆除至少 85%' }, { type: 'neighbor', max: 0.1, text: '样板间损坏不超过 10%' }],
    extras: [{ type: 'budget', max: 3000, text: '耗材不超过 ¥3,000', reward: 3500 }, { type: 'clue', item: 'unfinished-page', text: '找到夹在工地里的那页笔记', reward: 2500 }],
    items: [
      page(1, 'unfinished', 0, 2.6, '一层正中，柱网中间', '烂尾楼最好拆，也最难拆。好拆在没有人住，难拆在有人等。先断中柱，再断边柱，让它往里坐。——如果这页被你捡到，说明你已经走得比我想的远。'),
      { id: 'unfinished-model', name: '售楼处金色沙盘', value: 1800, pos: v3(21.4, 0.25, 7), hint: '样板间西南墙角外' },
      { id: 'unfinished-cable', name: '一盘没拆封的电缆', value: 1400, pos: v3(-12.4, 3.6, -3.3), hint: '二层西北角，北侧有梯子' },
    ],
    ladders: [{ x: -12.4, z: -7.2, nx: 0, nz: -1, top: 3.5 }],
    spawn: { pos: v3(-4, 0, 23), yaw: -0.1 }, truck: { pos: v3(-17, 0, 24), yaw: -0.5 },
  },
  {
    id: 'crane', name: '停摆三年的塔吊', tag: '塔吊', client: '罗大钩吊装', theme: 'city', time: 'overcast', radius: 34,
    brief: '六十多米高的塔吊，工地停了它也没人管，尾巴上的配重还被人偷走三块。塔身早就往东歪了，一刮大风，西边学校就得停课。北边工棚里还住着留守工人。往东倒，那边是空地。',
    tip: '塔身是格构的，很轻，根子却只有四条腿。东边两条要一起断：先断一条，它就斜着倒，出了划线区。',
    build: towerCrane, fee: 38000, scrap: 1, alarm: 160, lateFee: 110, neighborCost: 30000,
    zone: { cx: 37, cz: 2, hx: 36, hz: 20 },
    goals: [{ type: 'demolish', min: 0.85, text: '拆除至少 85%' }, { type: 'zone', min: 0.6, text: '六成以上落在东侧划线区' }, { type: 'neighbor', max: 0.08, text: '学校与工棚损坏不超过 8%' }],
    extras: [{ type: 'neighbor', max: 0.03, text: '学校与工棚损坏不超过 3%', reward: 4500 }, { type: 'evac', text: '警报后 160 秒内回到皮卡', reward: 3500 }],
    items: [
      page(2, 'crane', -3.4, -5, '塔吊基座西北侧', '高的东西不怕重，怕偏。塔吊的平衡重是它的命，也是它的软肋。你要让它倒，不用推，把它的脚抽走一半就行。'),
      { id: 'crane-log', name: '塔司的保温杯', value: 900, pos: v3(11, 0.25, -10.5), hint: '东北角空地' },
      { id: 'crane-winch', name: '起升卷扬机铜芯', value: 2600, pos: v3(-13.4, 0.25, 11.6), hint: '学校东南墙角外' },
    ],
    spawn: { pos: v3(12, 0, 27), yaw: 0.4 }, truck: { pos: v3(-9, 0, 31), yaw: 0.2 },
  },
  {
    id: 'twins', name: '比翼双子楼', tag: '双子楼', client: '比翼业主委员会', theme: 'city', time: 'morning', radius: 40, homes: false,
    brief: '两座十三层的楼中间吊着一条连廊，地基一边沉了四十公分，连廊快被扯断了。北面菜市场照常营业，西边那栋还住着人。',
    tip: '两座楼手拉着手。先倒的那座会拖着连廊去拽另一座，拽得动拽不动，看你留了多少柱子。',
    build: twins, fee: 42000, scrap: 0.25, alarm: 210, lateFee: 130, neighborCost: 36000,
    goals: [{ type: 'demolish', min: 0.85, text: '两座楼都拆，至少 85%' }, { type: 'neighbor', max: 0.12, text: '菜市场与西楼损坏不超过 12%' }],
    extras: [{ type: 'neighbor', max: 0.06, text: '邻楼损坏不超过 6%', reward: 6000 }, { type: 'budget', max: 5200, text: '耗材不超过 ¥5,200', reward: 4000 }],
    items: [
      page(3, 'twins', 0, -12, '两楼之间、连廊正下方偏北', '两座楼之间要是有根绳，先看绳子拴在谁身上。我和你妈也这样，她松手的时候我没站稳。'),
      { id: 'twins-plaque', name: '“百年好合”铜匾', value: 3200, pos: v3(12.5, 0.25, 6), hint: '东楼一层大厅' },
      { id: 'twins-fish', name: '大堂锦鲤摆件', value: 2400, pos: v3(-12.5, 0.25, 6), hint: '西楼一层大厅' },
    ],
    spawn: { pos: v3(0, 0, 27), yaw: 0 }, truck: { pos: v3(18, 0, 29), yaw: 0.6 },
  },
  {
    id: 'supertall', name: '云顶中心', tag: '超高层', client: '临汐市应急管理局', theme: 'city', time: 'dusk', radius: 50,
    brief: '连塔尖一百六十多米。混凝土标号造假，风一吹，顶楼的水杯会自己走。东西两边都是居民楼，只能原地往下坐。全市都看着。',
    tip: '九根巨柱，两片核心墙。让中间比四周早断一小会儿，零点二五秒最稳，它会把自己收进去；拖得越久越容易歪，四角早断就往外躺。',
    build: supertall, fee: 64000, scrap: 0.25, alarm: 260, lateFee: 200, neighborCost: 60000,
    goals: [{ type: 'demolish', min: 0.85, text: '拆除至少 85%' }, { type: 'neighbor', max: 0.12, text: '两侧居民楼损坏不超过 12%' }, { type: 'budget', max: 9000, text: '耗材预算 ¥9,000 以内' }],
    extras: [{ type: 'neighbor', max: 0.06, text: '居民楼损坏不超过 6%', reward: 9000 }, { type: 'evac', text: '警报后 260 秒内回到皮卡', reward: 6000 }],
    items: [
      page(4, 'supertall', 5, 5, '一层大堂，中柱东南侧', '一百六十米的楼和三米的墙，道理是一样的：重量要有路走。你给它断一条，它就去挤另一条；都断了，它就回地上。人也得有路走。'),
      { id: 'supertall-core', name: '取芯试块（C15）', value: 5200, pos: v3(6, 0.25, -13.6), hint: '北侧外墙脚下' },
      { id: 'supertall-pen', name: '奠基金铲', value: 4600, pos: v3(-6, 0.25, 14), hint: '南门口台阶旁' },
    ],
    spawn: { pos: v3(6, 0, 38), yaw: 0.1 }, truck: { pos: v3(-16, 0, 42), yaw: -0.4 },
  },
];

export const FIRE_AND_IRON: LevelDef[] = [
  {
    id: 'tanks', name: '东厂储油罐区', tag: '储油罐', client: '苏见山', theme: 'plant', time: 'morning', radius: 38,
    brief: '三座空油罐，洗过三遍，放心动火。罐壁只有一指厚，全靠自己是个圆。西南角的控制室还连着在线监测，别断电。',
    tip: '薄壳怕开口。在罐底啃掉大半圈，剩下的那点钢板会自己皱起来。推土机在这儿很好使。',
    build: tankFarm, fee: 38000, scrap: 0.25, alarm: 0, lateFee: 0, neighborCost: 24000,
    goals: [{ type: 'demolish', min: 0.8, text: '拆除至少 80%' }, { type: 'neighbor', max: 0.08, text: '控制室损坏不超过 8%' }],
    extras: [{ type: 'steel', min: 780, text: '回收钢材 780 吨以上', reward: 5000 }, { type: 'budget', max: 1600, text: '耗材不超过 ¥1,600', reward: 4000 }],
    items: [
      page(5, 'tanks', -3, 4, '三座罐子中间的空地', '铁皮能站住，是因为它弯成了圆。人也一样，别太直。'),
      { id: 'tanks-gauge', name: '黄铜液位计', value: 2200, pos: v3(28, 0.25, -4), hint: '东侧围挡边' },
      { id: 'tanks-valve', name: '一箱球阀', value: 2800, pos: v3(-26, 0.25, 6.4), hint: '控制室东北角外' },
    ],
    spawn: { pos: v3(8, 0, 28), yaw: 0.1 }, truck: { pos: v3(-16, 0, 31), yaw: -0.3 },
  },
  {
    id: 'gantry', name: '三号泊位龙门吊', tag: '龙门吊', client: '临汐港务局', theme: 'port', time: 'noon', radius: 36, water: { cx: 256, cz: 0, hx: 240, hz: 420, sea: true },
    brief: '台风把三号吊的大梁吹歪了，伸在海面上三十多米，船不敢靠。陆侧调度楼还在用，北边那几只箱子是别人的货。',
    tip: '海侧两条腿扛着整条前伸臂。断了它们，整台吊会朝海里跪下去。',
    build: portCrane, fee: 46000, scrap: 0.25, alarm: 200, lateFee: 130, neighborCost: 36000,
    goals: [{ type: 'demolish', min: 0.85, text: '拆除至少 85%' }, { type: 'neighbor', max: 0.15, text: '调度楼损坏不超过 15%' }],
    extras: [{ type: 'steel', min: 820, text: '回收钢材 820 吨以上', reward: 6000 }, { type: 'time', text: '警报后 200 秒内收工', reward: 4000 }],
    items: [
      page(6, 'gantry', 0, 4, '门架正下方', '海边的铁锈得快，海边的人老得也快。我在这儿等了一班船，等了三天，想明白一件事：有些东西不能拆，只能撑。'),
      { id: 'gantry-horn', name: '老式雾笛', value: 3400, pos: v3(-20.6, 0.25, -14), hint: '调度楼东南角外' },
      { id: 'gantry-hook', name: '四十吨吊钩', value: 3000, pos: v3(13, 0.25, 7), hint: '前伸臂下方码头面' },
    ],
    spawn: { pos: v3(-5, 0, 28), yaw: 0 }, truck: { pos: v3(-20, 0, 29), yaw: -0.5 },
  },
  {
    id: 'furnace', name: '临钢二号高炉', tag: '高炉', client: '临钢资产处', theme: 'plant', time: 'dusk', radius: 40,
    brief: '炉火熄了十二年。热风炉、上料斜桥、炉体，一锅端。南边那栋红砖房要改成钢厂博物馆，老师傅们盯着呢。',
    tip: '炉子坐在八根混凝土柱上，外面那圈钢架只是扶着它。先断扶手，再抽板凳。',
    build: blastFurnace, fee: 54000, scrap: 0.25, alarm: 200, lateFee: 150, neighborCost: 42000,
    goals: [{ type: 'demolish', min: 0.7, text: '拆除至少 70%' }, { type: 'neighbor', max: 0.12, text: '博物馆损坏不超过 12%' }],
    extras: [{ type: 'neighbor', max: 0.06, text: '博物馆损坏不超过 6%', reward: 6500 }, { type: 'steel', min: 1900, text: '回收钢材 1,900 吨以上', reward: 6500 }],
    items: [
      page(7, 'furnace', 0, 1.6, '炉缸底下，八根柱子中间', '炉子再热，也是坐在柱子上的。十年前那天夜里我在白礁，看见比这个热得多的东西，它也有柱子，也快断了。'),
      { id: 'furnace-medal', name: '劳模奖章', value: 3600, pos: v3(-6, 0.25, 29.6), hint: '博物馆北墙根' },
      { id: 'furnace-iron', name: '最后一炉铁样', value: 4200, pos: v3(18, 0.25, -9), hint: '斜桥北侧' },
    ],
    spawn: { pos: v3(17, 0, 27), yaw: 0.5 }, truck: { pos: v3(26, 0, 33), yaw: 0.6 },
  },
  {
    id: 'cooling', name: '热电厂冷却塔', tag: '冷却塔', client: '临汐热电', theme: 'plant', time: 'morning', radius: 56,
    brief: '七十九米高、底口六十六米宽的一只混凝土碗，壁厚只有六十几公分。东西两边的泵房和开关站正供着半个城的暖气。',
    tip: '四十八根人字柱托着薄壳。断掉半圈多一点，壳口会先扭成椭圆，然后整个往里卷。',
    build: coolingTower, fee: 68000, scrap: 0.25, alarm: 200, lateFee: 180, neighborCost: 60000,
    goals: [{ type: 'demolish', min: 0.85, text: '拆除至少 85%' }, { type: 'neighbor', max: 0.12, text: '泵房与开关站损坏不超过 12%' }],
    extras: [{ type: 'neighbor', max: 0.06, text: '厂房损坏不超过 6%', reward: 9000 }, { type: 'evac', text: '警报后 200 秒内回到皮卡', reward: 6000 }],
    items: [
      page(8, 'cooling', 0, 0, '塔底水池正中，从柱子间走进去', '冷却塔是空的，里头只有风。第一次站进去的人都会抬头。你抬头了吗？——我现在每天抬头看的那只，不能让它倒。'),
      { id: 'cooling-fan', name: '检修铜钟', value: 4400, pos: v3(11, 0.25, -13), hint: '塔内北侧' },
      { id: 'cooling-film', name: '一箱老胶片', value: 3800, pos: v3(49.4, 0.25, -0.6), hint: '开关站西南角外' },
    ],
    spawn: { pos: v3(6, 0, 45), yaw: 0.1 }, truck: { pos: v3(-22, 0, 48), yaw: -0.4 },
  },
  {
    id: 'turbine', name: '北坡七号风机', tag: '风力机', client: '北坡风电', theme: 'valley', time: 'noon', radius: 34,
    brief: '叶片裂了，机舱烧过一次，基础也沉了，整座塔已经朝东歪了三度多。连叶尖八十七米，顺着它往东边坡地放。西边是牧民的石屋，南边箱变还带着电。',
    tip: '塔筒底下一圈十块钢板。朝东连着的四到六块一起断开，它就顺着歪的方向倒；留着一两块不管，它会在半路拧身子。',
    build: windTurbine, fee: 48000, scrap: 0.25, alarm: 140, lateFee: 150, neighborCost: 34000,
    zone: { cx: 53, cz: 0, hx: 53, hz: 29 },
    goals: [{ type: 'demolish', min: 0.8, text: '拆除至少 80%' }, { type: 'zone', min: 0.6, text: '六成以上落在东侧坡地' }, { type: 'neighbor', max: 0.08, text: '石屋与箱变损坏不超过 8%' }],
    extras: [{ type: 'neighbor', max: 0.03, text: '石屋与箱变损坏不超过 3%', reward: 6000 }, { type: 'zone', min: 0.75, text: '七成半以上落在划线区', reward: 6000 }],
    items: [
      page(9, 'turbine', -6, 5.6, '塔筒西南侧', '山上风大，写字手抖。给公司的那一分钱，是在山下镇上汇的。段姨要是查过，应该已经查到白礁了。'),
      { id: 'turbine-anemo', name: '风速仪', value: 2800, pos: v3(7, 0.25, -10), hint: '塔筒东北侧' },
      { id: 'turbine-bell', name: '头羊的铜铃', value: 1800, pos: v3(-20.4, 0.25, -5.8), hint: '石屋东南墙角外' },
    ],
    spawn: { pos: v3(3, 0, 33), yaw: 0.1 }, truck: { pos: v3(-6, 0, 35), yaw: 0.3 },
  },
];

export const SPANS: LevelDef[] = [
  {
    id: 'viaduct', name: '环线高架旧桥', tag: '高架桥', client: '临汐市交通局', theme: 'city', time: 'overcast', radius: 44,
    brief: '限高限重都拦不住超载车，箱梁里能听见钢筋响。今晚封路，明早通新桥。北面茶馆和信号楼离桥不到二十米。',
    tip: '每一跨都搭在两个墩上，断一个墩，两边的跨一起掉。墩子粗，桥面的接缝细。',
    build: viaduct, fee: 50000, scrap: 0.25, alarm: 220, lateFee: 180, neighborCost: 40000,
    goals: [{ type: 'demolish', min: 0.8, text: '拆除至少 80%' }, { type: 'neighbor', max: 0.1, text: '茶馆与信号楼损坏不超过 10%' }],
    extras: [{ type: 'time', text: '警报后 220 秒内收工', reward: 6000 }, { type: 'budget', max: 4500, text: '耗材不超过 ¥4,500', reward: 6000 }],
    items: [
      page(10, 'viaduct', 0, 0, '第三、第四座桥墩之间', '桥是给人过的，过完了，桥就老了。白礁那条路上也有座桥，断了，我走水路进去的。'),
      { id: 'viaduct-sign', name: '通车纪念牌', value: 3600, pos: v3(-32, 0.25, 2.6), hint: '第一、第二座桥墩之间' },
      { id: 'viaduct-tea', name: '茶馆寄存的紫砂壶', value: 4200, pos: v3(-1, 0.25, -21.8), hint: '茶馆东南角外' },
    ],
    spawn: { pos: v3(6, 0, 32), yaw: 0 }, truck: { pos: v3(-18, 0, 36), yaw: -0.3 },
  },
  {
    id: 'dome', name: '市体育馆穹顶', tag: '穹顶', client: '临汐市体育局', theme: 'lot', time: 'noon', radius: 44,
    brief: '三十年前全省最大的网壳，屋面漏了，节点锈了，大雪天不敢开门。西边运动员宿舍还住着省队的孩子。',
    tip: '穹顶往外撑，靠柱顶那圈混凝土环箍着。环断一处，力就漏了；柱子断一片，整个壳会朝那边沉。',
    build: dome, fee: 58000, scrap: 0.25, alarm: 200, lateFee: 180, neighborCost: 45000,
    goals: [{ type: 'demolish', min: 0.85, text: '拆除至少 85%' }, { type: 'neighbor', max: 0.08, text: '宿舍损坏不超过 8%' }],
    extras: [{ type: 'neighbor', max: 0.04, text: '宿舍损坏不超过 4%', reward: 7000 }, { type: 'evac', text: '警报后 200 秒内回到皮卡', reward: 6000 }],
    items: [
      page(11, 'dome', 0, 0, '场馆正中央，从南门进', '站在穹顶底下说话有回声。我喊了一声你的小名，它还了我三遍。——撑一个壳，要一圈人手拉手。我这边，只有两个人。'),
      { id: 'dome-ball', name: '决赛用球', value: 3800, pos: v3(-12, 0.25, 8), hint: '馆内西南看台下' },
      { id: 'dome-cup', name: '冠军奖杯', value: 5200, pos: v3(13, 0.25, -10), hint: '馆内东北角' },
    ],
    spawn: { pos: v3(3, 0, 40), yaw: 0 }, truck: { pos: v3(22, 0, 42), yaw: 0.5 },
  },
  {
    id: 'tvtower', name: '临汐电视塔', tag: '电视塔', client: '临汐广播电视台', theme: 'city', time: 'dusk', radius: 40,
    brief: '老塔的钢筋锈穿了，塔身往东歪了快两度，新塔下月开播。一百一十多米，顺着歪的方向往东边空地放。西边是还在播晚间新闻的演播楼，北边是家属楼。',
    tip: '跟烟囱一个道理，只是头重脚轻：塔楼那几百吨在六十多米高的地方。缺口开正，它就倒得正。',
    build: tvTower, fee: 74000, scrap: 0.25, alarm: 180, lateFee: 220, neighborCost: 70000,
    zone: { cx: 60, cz: 0, hx: 60, hz: 23 },
    goals: [{ type: 'demolish', min: 0.8, text: '拆除至少 80%' }, { type: 'zone', min: 0.6, text: '六成以上落在东侧空地' }, { type: 'neighbor', max: 0.08, text: '演播楼与家属楼损坏不超过 8%' }],
    extras: [{ type: 'neighbor', max: 0.04, text: '新闻照常播出（邻楼 ≤4%）', reward: 10000 }, { type: 'evac', text: '警报后 180 秒内回到皮卡', reward: 7000 }],
    items: [
      page(12, 'tvtower', -9.6, 7.6, '塔脚西南侧', '那年电视台播了三天白礁，第四天就不播了。没人播不等于没事。外面那层炸开了，里面那层还好好的，得有人守着它别被外面的砸坏。'),
      { id: 'tvtower-tape', name: '第一天的开播录像带', value: 5400, pos: v3(8, 0.25, -12), hint: '塔脚东北侧' },
      { id: 'tvtower-lens', name: '旧转播镜头', value: 4800, pos: v3(-18.4, 0.25, 14.6), hint: '演播楼东南角外' },
    ],
    spawn: { pos: v3(16, 0, 34), yaw: 0.5 }, truck: { pos: v3(-10, 0, 40), yaw: 0.2 },
  },
  {
    id: 'cablebridge', name: '临江斜拉桥', tag: '斜拉桥', client: '临汐市交通局', theme: 'valley', time: 'morning', radius: 52, water: { cx: 16, cz: -8, hx: 9, hz: 45 },
    mounds: [{ x: -73, z: 0, rx: 25, rz: 20, h: 14.4 }, { x: 73, z: 0, rx: 25, rz: 20, h: 14.4 }],
    brief: '江改了道，桥还悬在枯河床上。拉索一根一根地断，剩下的越绷越紧。北岸渡口的老房子是文保，碰掉一块瓦都要写检查。',
    tip: '桥面挂在索上，索挂在塔上，塔站在两条腿上。打塔腿最快；剪索便宜，可剪掉一侧，塔会往另一侧倒。',
    build: cableBridge, fee: 80000, scrap: 0.25, alarm: 210, lateFee: 220, neighborCost: 60000,
    goals: [{ type: 'demolish', min: 0.75, text: '拆除至少 75%' }, { type: 'neighbor', max: 0.06, text: '渡口老屋损坏不超过 6%' }],
    extras: [{ type: 'demolish', min: 0.85, text: '拆除至少 85%', reward: 9000 }, { type: 'budget', max: 6000, text: '耗材不超过 ¥6,000', reward: 7000 }],
    items: [
      page(13, 'cablebridge', 0, 5, '索塔两腿之间', '索只会拉，不会推；柱只会推，不会拉。白礁那边缺的是能拉的。我把能找到的钢索都用上了，今年春天又断了一根。'),
      { id: 'cablebridge-lock', name: '一串同心锁', value: 4200, pos: v3(-24, 0.25, 4), hint: '西侧桥面下' },
      { id: 'cablebridge-oar', name: '渡口老船桨', value: 5000, pos: v3(27.8, 0.25, -20.8), hint: '老屋西南角外' },
    ],
    spawn: { pos: v3(-4, 0, 36), yaw: 0 }, truck: { pos: v3(-20, 0, 42), yaw: -0.3 },
  },
  {
    id: 'dam', name: '青石岭老水坝', tag: '老水坝', client: '临汐市水利局', theme: 'valley', time: 'mist', radius: 46, water: { cx: 0, cz: -25, hx: 38, hz: 15 },
    mounds: [{ x: -72, z: -6, rx: 34, rz: 36, h: 26 }, { x: 72, z: -6, rx: 34, rz: 36, h: 26 }],
    brief: '库水已经放空，坝身裂缝能塞进胳膊。上游要恢复河道，坝得拆。下游的水电站小楼和水文站要留着，继续记水位。',
    tip: '十片支墩顶着挡水墙，像十个人背靠一扇门。中间的先撤，两边的就得替它们扛。',
    build: dam, fee: 86000, scrap: 0.25, alarm: 220, lateFee: 220, neighborCost: 60000,
    goals: [{ type: 'demolish', min: 0.75, text: '拆除至少 75%' }, { type: 'neighbor', max: 0.08, text: '水电站与水文站损坏不超过 8%' }],
    extras: [{ type: 'neighbor', max: 0.04, text: '两栋小楼损坏不超过 4%', reward: 9000 }, { type: 'evac', text: '警报后 220 秒内回到皮卡', reward: 8000 }],
    items: [
      page(14, 'dam', 0, 15.5, '坝脚下游，中间两片支墩之间的空地', '坝拆了，水就回来了。东西守久了，人会以为自己就是坝。段姨说你像我，这话不算夸你。'),
      { id: 'dam-ruler', name: '搪瓷水位尺', value: 4400, pos: v3(17.4, 0.25, 27.4), hint: '水文站西北角外' },
      { id: 'dam-wheel', name: '黄铜闸门手轮', value: 5600, pos: v3(-24, 0.25, 15), hint: '坝脚西段下游' },
    ],
    spawn: { pos: v3(4, 0, 38), yaw: 0 }, truck: { pos: v3(32, 0, 43), yaw: 0.6 },
  },
];

export const RUINS: LevelDef[] = [
  {
    id: 'silo', name: '粉尘爆炸后的粮仓', tag: '粮仓', client: '临汐市应急管理局', theme: 'ruin', time: 'overcast', radius: 32,
    mounds: [{ x: 14.2, z: 10.6, rx: 6.2, rz: 5.0, h: 2.7, grain: true }, { x: 25.5, z: 8.2, rx: 4.6, rz: 2.8, h: 1.3, rubble: true }],
    brief: '粉尘从工作塔一路炸到最东边那座筒仓：仓顶掀没了，筒壁炸开一个大口子，粮食淌了一地，输送廊断在半空。南边磨坊里堆着没来得及搬的粮，那是全镇过冬的口粮。',
    tip: '筒仓底下是一圈支墩，车从中间开进去。整排仓已经往北歪了两度：把每座仓北边的三个墩子断掉，它自己会往北倒，磨坊就没事。墩子厚，药包威力低于 3 级只崩得掉一层皮。',
    build: silos, fee: 72000, scrap: 0.25, alarm: 200, lateFee: 220, neighborCost: 50000,
    goals: [{ type: 'demolish', min: 0.75, text: '拆除至少 75%' }, { type: 'neighbor', max: 0.2, text: '磨坊损坏不超过 20%' }],
    extras: [{ type: 'neighbor', max: 0.1, text: '磨坊损坏不超过 10%', reward: 9000 }, { type: 'budget', max: 6500, text: '耗材不超过 ¥6,500', reward: 7000 }],
    items: [
      page(15, 'silo', -10, -8.6, '西边两座筒仓北侧', '灾后的房子会骗人：看着站着的，里头断了；看着歪着的，还能撑十年。敲一敲，听一听，别信眼睛。'),
      { id: 'silo-scale', name: '老地磅铜砣', value: 5200, pos: v3(20.4, 0.25, 6.4), hint: '工作塔西南角' },
      { id: 'silo-seed', name: '一罐留种的麦子', value: 4600, pos: v3(-4.6, 0.25, 25.6), hint: '磨坊西北角外' },
    ],
    spawn: { pos: v3(-13, 0, 27), yaw: -0.1 }, truck: { pos: v3(-22, 0, 31), yaw: -0.4 },
  },
  {
    id: 'burnt', name: '火灾后的纺织厂', tag: '火场', client: '临汐市应急管理局', theme: 'ruin', time: 'noon', radius: 36,
    brief: '烧了一夜，中间两榀钢架软得像面条，随时会带着旁边的一起躺下。北边仓库里还有没烧的货，也还有人要领的工资。',
    tip: '过火的钢只剩两三成力气。看受力图里最红的那几根，碰一下可能就全来了，先想好自己站哪儿。架子倒了，砖墙多半还立着，拿推土机去推。',
    build: burntWorks, fee: 62000, scrap: 0.25, alarm: 160, lateFee: 220, neighborCost: 45000,
    goals: [{ type: 'demolish', min: 0.8, text: '拆除至少 80%' }, { type: 'neighbor', max: 0.08, text: '仓库损坏不超过 8%' }],
    extras: [{ type: 'steel', min: 430, text: '回收钢材 430 吨以上', reward: 6000 }, { type: 'time', text: '警报后 160 秒内收工', reward: 7000 }],
    items: [
      page(16, 'burnt', -22.5, 3.6, '厂房西跨', '火最后灭在我手里。那天夜里在白礁，里面那层壳没裂，外面那层全碎了，挂在壳顶上。谁都不敢拆，因为拆歪一点，壳就保不住。'),
      { id: 'burnt-loom', name: '没烧坏的提花机头', value: 5400, pos: v3(22.5, 0.25, -4.5), hint: '厂房东跨' },
      { id: 'burnt-box', name: '工资铁柜', value: 6200, pos: v3(0, 0.25, -16), hint: '厂房与仓库之间' },
    ],
    spawn: { pos: v3(5, 0, 28), yaw: 0 }, truck: { pos: v3(-22, 0, 30), yaw: -0.5 },
  },
  {
    id: 'quake', name: '震后危楼', tag: '危楼', client: '临汐市应急管理局', theme: 'ruin', time: 'storm', radius: 32, homes: true,
    brief: '八层住宅，底层错开了半步，整栋往东歪，靠救援队打的两根木撑顶着。西边卫生所和北边安置点都住着人。余震随时会来。',
    tip: '它已经想往东倒了。顺着它最省力，可东边的木撑一断，你就没有第二次机会。',
    build: quakeBlock, fee: 88000, scrap: 0.25, alarm: 180, lateFee: 260, neighborCost: 70000,
    goals: [{ type: 'demolish', min: 0.85, text: '拆除至少 85%' }, { type: 'neighbor', max: 0.1, text: '卫生所与安置点损坏不超过 10%' }],
    extras: [{ type: 'neighbor', max: 0.05, text: '两处安置点损坏不超过 5%', reward: 12000 }, { type: 'evac', text: '警报后 180 秒内回到皮卡', reward: 9000 }],
    items: [
      page(17, 'quake', 0, 3, '底层正中', '撑了十年，我学会一件事：要保住里面的，得先把外面的拿走。我一个人拿不动，也没有人信得过。然后我听说铁砧拆了满仓大厦，两边的楼一块玻璃都没碎。'),
      { id: 'quake-photo', name: '一本全家福相册', value: 6000, pos: v3(-8, 0.25, 9.6), hint: '南侧阳台下' },
      { id: 'quake-violin', name: '琴盒', value: 6800, pos: v3(-20.8, 0.25, -8.6), hint: '卫生所东北角外' },
    ],
    spawn: { pos: v3(3, 0, 26), yaw: 0 }, truck: { pos: v3(-16, 0, 30), yaw: -0.3 },
  },
  {
    id: 'reactor', name: '白礁电站四号厂房', tag: '核电废墟', client: '白礁善后处', theme: 'ruin', time: 'dusk', radius: 54,
    mounds: [{ x: 9, z: -38.5, rx: 13, rz: 8, h: 3.4, rubble: true }, { x: -19, z: -35.5, rx: 9, rz: 6.5, h: 2.6, rubble: true }, { x: 20, z: -34, rx: 8, rz: 5.5, h: 2.2, rubble: true }],
    brief: '十年前的事故把反应堆厂房的北墙整面掀掉，楼板、屋架和九十多米的排气塔一直悬在内层安全壳头顶。壳是完好的，也必须完好。把外面这一整座拿掉，别砸坏坑底那座圆壳。',
    tip: '不用一口气拆完，这里没有巡查队，分几轮来。先从南边的汽机厂房和除氧间动手，再断反应堆厂房的外墙根；外墙底层断掉一多半，上面会整片塌下来。安全壳很厚，经得起砸，别直接在它身上动工具就行。',
    build: reactor, fee: 160000, scrap: 0.25, alarm: 0, lateFee: 0, neighborCost: 160000,
    goals: [{ type: 'demolish', min: 0.6, text: '拆除外层残骸至少 60%' }, { type: 'neighbor', max: 0.25, text: '安全壳损坏不超过 25%' }],
    extras: [{ type: 'neighbor', max: 0.12, text: '安全壳损坏不超过 12%', reward: 24000 }, { type: 'demolish', min: 0.8, text: '清到 80% 以上', reward: 18000 }],
    items: [
      page(18, 'reactor', -24.4, -11.4, '反应堆厂房西墙外，黄色钢架脚下', '最后一页。壳顶东侧第三根撑是我昨天换的，还热乎。你拆的时候别怕声音大，我在隔离线外面听着。——秦守一'),
      { id: 'reactor-badge', name: '值班员的胸牌', value: 8000, pos: v3(12.4, 0.25, 27), hint: '汽机厂房里，两榀塌下来的屋架之间' },
      { id: 'reactor-lamp', name: '还亮着的应急灯', value: 9000, pos: v3(30, 0.25, -2.6), hint: '通风楼南墙外' },
    ],
    spawn: { pos: v3(8, 0, 55), yaw: 0.1 }, truck: { pos: v3(-12, 0, 57.5), yaw: -0.3 },
  },
];
