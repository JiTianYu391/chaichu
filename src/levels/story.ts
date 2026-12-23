import type { SaveData } from '../save/schema';
import { CLUES } from './index';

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
];

export const visibleMails = (s: SaveData): Mail[] => MAILS.filter((m) => m.when(s));
export const unreadCount = (s: SaveData): number => visibleMails(s).filter((m) => !s.mailsRead.includes(m.id)).length;
