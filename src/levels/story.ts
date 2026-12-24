import type { SaveData } from '../save/schema';
import { CLUES, PAGES } from './index';

export interface Mail {
  id: string;
  from: string;
  role: string;
  subject: string;
  body: string[];
  when: (s: SaveData) => boolean;
}

const done = (s: SaveData, id: string): boolean => (s.levels[id]?.stars ?? 0) > 0;
const has = (s: SaveData, id: string): boolean => s.found.includes(id);
export const clueCount = (s: SaveData): number => CLUES.filter((c) => s.found.includes(c)).length;

export const pageCount = (s: SaveData): number => PAGES.filter((c) => s.found.includes(c)).length;

/** 剧情全部通过邮件推进；顺序即时间顺序 */
export const MAILS: Mail[] = [
  {
    id: 'welcome', from: '段姨', role: '铁砧拆除 · 会计兼调度', subject: '老板，账上只剩这把锤子了', when: () => true,
    body: [
      '你舅舅把公司留给你的时候没说实话：吊车抵押了，炸药证在，炸药没了，账上是零。',
      '好消息是大锤还在，而且用它不花钱。林奶奶那边有个小活，合同我放在“合同”里了。',
      '记住一条，楼不是砸碎的，是自己把自己压垮的。先看清重量往哪儿走，再下手。',
    ],
  },
  {
    id: 'house-done', from: '林秀枝', role: '房主', subject: '谢谢，院子一下就敞亮了', when: (s) => done(s, 'house'),
    body: ['拆得利索，邻居都来看热闹。儿子说地基下礼拜就能打。', '你要是缺活儿，城南有个车库空了十年，收废钢的老古一直想找人。'],
  },
  {
    id: 'house-box', from: '林秀枝', role: '房主', subject: '那只铁盒', when: (s) => has(s, 'house-box'),
    body: ['盒子里是老伴当年画的厂区管线图，他在化工厂干了三十年。', '图上有一根管子他用红笔圈了三遍，旁边写着“不该通到水塔”。我看不懂，你留着吧，兴许有用。'],
  },
  {
    id: 'garage-offer', from: '古三通', role: '古氏废钢', subject: '钢！要整的！', when: (s) => done(s, 'house'),
    body: ['兄弟，车库那活你接。钢材按吨收，越整越值钱，用炸的我可要压价。', '别嫌我啰嗦：柱子一断，上面自己会下来，省锤子。'],
  },
  {
    id: 'garage-log', from: '段姨', role: '铁砧拆除', subject: '那本值班日志我翻了', when: (s) => has(s, 'garage-log'),
    body: ['十年前每周三凌晨两点，都有罐车进出这个车库，车牌全是满仓置业的。', '一个卖房子的，半夜运什么罐车？'],
  },
  {
    id: 'office-offer', from: '钱满仓', role: '满仓置业董事长', subject: '听说你手快', when: (s) => done(s, 'garage'),
    body: ['旧办公楼，周一前我要看到平地。钱不是问题，问题是别问问题。', '隔壁楼还在上班。巡查队的老周鼻子灵，一有动静他就到。你们自己把握时间。'],
  },
  {
    id: 'patrol', from: '周正', role: '市容巡查队', subject: '例行提醒', when: (s) => done(s, 'garage'),
    body: ['看图纸、量尺寸、敲敲打打，我不管。', '一旦有楼板落地或者爆破响，我的车就出发。规定时间之内收工离场，大家都省事；晚一秒罚一秒的钱。'],
  },
  {
    id: 'office-ledger', from: '段姨', role: '铁砧拆除', subject: '账本只剩一半，但够看了', when: (s) => has(s, 'office-ledger'),
    body: ['“东厂处置费”，每月一笔，付给化工厂；化工厂同一天又转回来一笔“咨询费”。', '林奶奶那张图上，东厂的管子通着水塔。老板，这事不小。'],
  },
  {
    id: 'su-hello', from: '苏见山', role: '市环境监测站', subject: '想请你拆一座水塔', when: (s) => done(s, 'office'),
    body: ['我查东厂地下水三年，每次报告都被压下来。水塔拆了，才能挖出底下那根暗管。', '塔底有我藏的一只水样箱，麻烦先取出来。塔要往东倒，别压到泵房。'],
  },
  {
    id: 'su-sample', from: '苏见山', role: '市环境监测站', subject: '水样结果', when: (s) => has(s, 'tower-sample'),
    body: ['超标四百倍。暗管另一头就是化工厂的烟囱基座。', '排放监测探头应该还封在烟囱内膛里。有人比我们更想让那根烟囱消失。'],
  },
  {
    id: 'chimney-offer', from: '钱满仓', role: '满仓置业董事长', subject: '最后一单，三倍价', when: (s) => done(s, 'watertower'),
    body: ['化工厂的烟囱，检查组下周到，我要它这周就没。', '你前几单办得漂亮，所以才找你。拿钱，拆完，忘掉。'],
  },
  {
    id: 'chimney-probe', from: '苏见山', role: '市环境监测站', subject: '探头里的数据还在', when: (s) => has(s, 'chimney-probe'),
    body: ['十年的夜间排放记录，一秒不差。他以为拆了烟囱就没了证据，结果是你把证据挖出来的。', '材料我已经递上去了。'],
  },
  {
    id: 'court', from: '临汐市法院', role: '执行局', subject: '委托拆除：满仓大厦', when: (s) => done(s, 'chimney'),
    body: ['经查，满仓大厦系违法建筑，依法强制拆除。', '大厦两侧均为居民楼，拆除经费由财政列支，不得超出预算。鉴于贵公司的专业能力，特此委托。'],
  },
  {
    id: 'ending-full', from: '苏见山', role: '市环境监测站', subject: '六件证据，一件不少', when: (s) => done(s, 'highrise') && clueCount(s) >= 6,
    body: [
      '管线图、日志、账本、水样、探头，还有保险箱里那份他亲笔签的处置协议。钱满仓当庭认了。',
      '东厂那片地下周开始清污。林奶奶说，等水清了请你喝茶。',
      '铁砧这块招牌，立住了。',
    ],
  },
  {
    id: 'ending-part', from: '段姨', role: '铁砧拆除', subject: '楼是没了，案子还差口气', when: (s) => done(s, 'highrise') && clueCount(s) < 6,
    body: ['满仓大厦成了一片平地，可法院说证据链还缺几环，钱满仓暂时取保。', '我们拆过的那些地方，兴许还落下了什么。合同都能重做，回去找找看。'],
  },
  // ───── 第二章 天际线 ─────
  {
    id: 'cent', from: '段姨', role: '铁砧拆除 · 会计兼调度', subject: '账上多了一分钱', when: (s) => done(s, 'highrise'),
    body: [
      '满仓大厦上了新闻，市里把几栋没人敢动的楼都挂到了我们名下，合同我放好了。装备店也来了一批大家伙，记得去看看。',
      '另外有件事，我琢磨了很久还是得告诉你。每个月一号，公司账上都会多出一分钱，附言只有两个字：“还在”。',
      '从你舅舅走的那个月算起，十年，一次没断过。',
    ],
  },
  {
    id: 'hao-hello', from: '郝一梁', role: '市住建局 · 结构工程师', subject: '自我介绍，顺便派活', when: (s) => done(s, 'highrise'),
    body: ['我是负责复核危楼的，大家叫我郝工。满仓大厦我站在警戒线外看完的，两边的楼一块玻璃都没掉，服气。', '锦绣天成那栋烂尾楼，业主等了八年。先拆掉，才谈得上重建。', '图纸我看过了，奇怪的是，十几年前已经有人做过一份拆除推演，字很丑，算得很准。'],
  },
  {
    id: 'page-1', from: '段姨', role: '铁砧拆除', subject: '这是你舅舅的字', when: (s) => has(s, 'unfinished-page'),
    body: ['纸是他常用的那种施工日志，边角还有茶渍，错不了。页码写着“1”，后面肯定还有。', '他走之前那几年，把全省的老建筑几乎跑了一遍。我以为他在找活，原来他在留话。', '捡到的笔记我都收在“档案”里了，随时能翻。'],
  },
  {
    id: 'crane-offer', from: '罗大钩', role: '罗大钩吊装', subject: '塔吊的事拜托了', when: (s) => done(s, 'unfinished'),
    body: ['那台吊是我装的，工地黄了，我的钱也黄了，可它还立在那儿。每次刮大风我都睡不着。', '学校在西边，工棚在南边。只能往东。你要是砸了工棚，里头那几个老兄弟可没别的地方去。'],
  },
  {
    id: 'twins-offer', from: '方阿姨', role: '比翼业主委员会', subject: '两栋楼，一条心', when: (s) => done(s, 'crane'),
    body: ['我们委员会开了二十七次会，终于同意拆了。', '北边菜市场千万别碰，周六早市三百多个摊位。老头子说你们要是拆得漂亮，请你们吃葱油饼。'],
  },
  {
    id: 'supertall-offer', from: '郝一梁', role: '市住建局 · 结构工程师', subject: '一百六十米', when: (s) => done(s, 'twins'),
    body: ['云顶中心的取芯结果出来了，设计强度的三分之一。它现在还站着，靠的是运气。', '方案会开了三轮，专家们最后都看着我，我说我认识一家公司，叫铁砧。', '这一单要是成了，以后没人会再问你们行不行。'],
  },
  {
    id: 'patrol-2', from: '周正', role: '市容巡查队', subject: '本队长改主意了', when: (s) => done(s, 'supertall'),
    body: ['云顶那天，全队都在路口维持秩序，没人掐表。', '规定还是规定，警报响了照样算时间。不过以后你们公司的车，进城不用再停下来登记了。'],
  },
  // ───── 第三章 铁与火 ─────
  {
    id: 'su-iron', from: '苏见山', role: '市环境监测站', subject: '东厂那片地，轮到大件了', when: (s) => done(s, 'supertall'),
    body: ['清污做到第二期，老工业要整体退场：油罐、码头、高炉、冷却塔。都是钢和混凝土做的庞然大物，跟楼房不是一个脾气。', '薄壳结构特别倔，完整的时候谁都推不动，开了口子就一泻千里。你得适应一下。'],
  },
  {
    id: 'gu-iron', from: '古三通', role: '古氏废钢', subject: '发财了发财了', when: (s) => done(s, 'supertall'),
    body: ['油罐、龙门吊、高炉！兄弟，这得多少吨！车队我已经包下来了，全收！', '还是那句话，整的比碎的值钱。'],
  },
  {
    id: 'port-hello', from: '陆港生', role: '临汐港 · 老引水员', subject: '十年前我载过一个人', when: (s) => done(s, 'tanks'),
    body: ['听说你是老秦的外甥。十年前白礁出事第二天，路断了，有个人在码头等了三天船，要往里走。', '所有船都往外开，只有他要进去。我问他去干什么，他说：“撑一下。”', '三号吊下面他坐过的地方，我一直没让人打扫。'],
  },
  {
    id: 'furnace-offer', from: '梅师傅', role: '临钢二号高炉 · 最后一任炉长', subject: '手下留情', when: (s) => done(s, 'gantry'),
    body: ['炉子该拆，我没意见。可南边那栋红砖房是我们的更衣室，墙上还有八四年的光荣榜。', '拆的那天，老伙计们想在路边站一会儿，给它送个行。'],
  },
  {
    id: 'bank', from: '段姨', role: '铁砧拆除', subject: '那一分钱是从哪儿汇的', when: (s) => done(s, 'cooling'),
    body: ['我托银行的老姐妹查了。汇款网点在白礁镇，全镇现在登记在册的人口：两个。', '白礁。十年前电站出事的那个白礁。', '他不是跑了，他是一直在那儿。'],
  },
  {
    id: 'turbine-offer', from: '巴特尔', role: '北坡牧民', subject: '那个大风扇', when: (s) => done(s, 'cooling'),
    body: ['叶子裂了以后，夜里响得像狼叫，羊都不下奶了。', '往东边倒，东边的草今年轮休。我的房子是石头的，可也经不起那么大的家伙。'],
  },
  // ───── 第四章 跨越 ─────
  {
    id: 'bridge-offer', from: '郝一梁', role: '市住建局 · 结构工程师', subject: '往白礁的路', when: (s) => done(s, 'turbine'),
    body: ['我查了老档案。白礁四号厂房当年外层炸开，内层安全壳没有破，这是整件事唯一的幸运。', '官方方案是“等技术成熟”，一等就是十年。可外层残骸就悬在壳顶上，按理早该塌了，它没有。有人在里头一直加固。', '要把大型设备运进白礁，沿线几座老桥、老坝都得先清掉。这条路，得由你来开。'],
  },
  {
    id: 'dome-offer', from: '叶教练', role: '市体育局', subject: '最后一场球', when: (s) => done(s, 'viaduct'),
    body: ['我在这个馆里打了八年，又教了二十年。上周孩子们自己打了一场告别赛，没有观众，喊得比哪次都响。', '宿舍就在西边，他们晚上还要睡觉，拜托了。'],
  },
  {
    id: 'tv-offer', from: '临汐广播电视台', role: '新闻部', subject: '我们会直播', when: (s) => done(s, 'dome'),
    body: ['塔拆的那一刻，正好是晚间新闻时间，主播会在隔壁演播楼里念稿。', '所以，请务必往东倒。务必。'],
  },
  {
    id: 'cable-offer', from: '陆港生', role: '临汐港 · 老引水员', subject: '过江', when: (s) => done(s, 'tvtower'),
    body: ['江改道以后，那座斜拉桥就悬在干河床上。老秦当年就是从桥底下摸过去的。', '北岸的渡口是我爷爷撑船的地方，留着它吧。'],
  },
  {
    id: 'dam-offer', from: '苏见山', role: '市环境监测站', subject: '把水还给河', when: (s) => done(s, 'cablebridge'),
    body: ['青石岭放空那天，我在坝底站了一下午，听见裂缝里往外渗水的声音。', '坝一拆，下游三十公里的水就通了，再往前，就是白礁。'],
  },
  // ───── 第五章 废墟 ─────
  {
    id: 'jiang', from: '江宁', role: '白礁善后处主任', subject: '先请您看三处现场', when: (s) => done(s, 'dam'),
    body: ['我找了十年能拆四号厂房的人，来的公司看一眼就走。', '在让您进白礁之前，请原谅我得先看看，您怎么对付一栋已经坏掉的房子。粮仓、纺织厂、震后的居民楼，都是急活，也都有人住在旁边。', '坏掉的房子不讲道理，请千万小心。'],
  },
  {
    id: 'burnt-offer', from: '段姨', role: '铁砧拆除', subject: '小心，那几榀钢已经软了', when: (s) => done(s, 'silo'),
    body: ['我年轻的时候在那家纺织厂做过会计。烧成这样，我心里不好受。', '你舅舅以前说过，过火的钢看着是钢，其实是面条。开工之前先按 T 看看受力。'],
  },
  {
    id: 'quake-offer', from: '周正', role: '市容巡查队 · 抗震救援分队', subject: '木撑是我们打的', when: (s) => done(s, 'burnt'),
    body: ['两根木头顶着六层楼，我们守了四天，人都出来了。', '现在轮到你了。余震预报还有两次，早拆早安心。安置点的孩子们会在窗口看。'],
  },
  {
    id: 'reactor-offer', from: '江宁', role: '白礁善后处主任', subject: '四号厂房', when: (s) => done(s, 'quake'),
    body: [
      '新的防护罩已经造好，停在三公里外的轨道上。它能罩住内层壳一百年，前提是外面那层残骸先拿掉。',
      '黄顶的圆壳绝对不能有事。除此之外，我没有别的要求，也不限时。',
      '还有一位老人，十年来不肯领补助，也不肯撤离。他听说是铁砧来，把自己打的钢撑图纸全交了出来，一共四百二十张。',
    ],
  },
  {
    id: 'ending-uncle', from: '秦守一', role: '你舅舅', subject: '还在', when: (s) => done(s, 'reactor') && pageCount(s) >= PAGES.length,
    body: [
      '十八页你都捡齐了，那我就不用从头解释了。',
      '当年我进去看了一眼，壳是好的，上面挂着三千吨的东西，谁碰谁塌。没人敢签字，我就先撑着。本想撑三个月，撑了十年。公司丢给你，是因为我实在走不开，又不想它倒。',
      '今天早上，新罩子推过来合上的时候，我在底下抬头看，头一回看不见天。挺好。',
      '一分钱我不寄了。让段姨把账平一下，告诉她，我回来吃晚饭。',
    ],
  },
  {
    id: 'ending-uncle-part', from: '江宁', role: '白礁善后处主任', subject: '防护罩合上了', when: (s) => done(s, 'reactor') && pageCount(s) < PAGES.length,
    body: ['今天早上七点，新防护罩就位。白礁这件事，到今天算是有了交代。', '那位老人站在底下看了很久，只问了一句：“我那些笔记，他捡齐了没有？”', '我没敢答。您要是方便，不妨回那些现场再找找。合同都可以重做。'],
  },
  {
    id: 'endless-open', from: '段姨', role: '铁砧拆除 · 会计兼调度', subject: '电话快被打爆了', when: (s) => done(s, 'reactor'),
    body: [
      '四号厂房上了新闻，现在全省的危楼都想找你。我把活分成三档：稳当活、正经活、硬骨头，做成一份就换一批。',
      '硬骨头要押保证金，达标才退，给得也多。名声越大，找来的活越难，价钱也越高。',
      '还有，工具满级以后，老罗说他能接着精修，一级一级往上加，就是贵。钱留着也不会下崽，看着花吧。',
    ],
  },
  {
    id: 'rank-5', from: '郝一梁', role: '市住建局 · 结构工程师', subject: '给你报了三级资质', when: (s) => s.endless.rank >= 5,
    body: ['材料是我填的，业绩那一栏写不下，另附了三页。', '资质上去以后，加固过的楼会慢慢多起来。同样的柱子，得多下点功夫。'],
  },
  {
    id: 'rank-12', from: '周正', role: '市容巡查队', subject: '本队长的一点建议', when: (s) => s.endless.rank >= 12,
    body: ['现在一听见响，队员们先打赌是不是你。', '赶工的合同时间确实紧。先把皮卡停的位置看清楚，再按起爆。别让我每次都在门口等你。'],
  },
  {
    id: 'rank-20', from: '古三通', role: '古氏废钢', subject: '我把仓库扩建了', when: (s) => s.endless.rank >= 20,
    body: ['托你的福，隔壁那块地我也买下来了，专门堆你送来的钢。', '以后哪天你想盖楼，记得找我买。旧是旧了点，每一根我都知道是从哪儿拆下来的。'],
  },
  {
    id: 'rank-35', from: '林秀枝', role: '第一位客户', subject: '院子里种了柿子', when: (s) => s.endless.rank >= 35,
    body: ['新房子住得很好。拆掉老屋的地方种了三棵柿子，今年头一回结果。', '电视里又看见你了。段姨说你忙，我就不打电话，柿子托人捎过去，趁软吃。'],
  },
];

export const visibleMails = (s: SaveData): Mail[] => MAILS.filter((m) => m.when(s));
export const unreadCount = (s: SaveData): number => visibleMails(s).filter((m) => !s.mailsRead.includes(m.id)).length;
