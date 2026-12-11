'use strict';

/**
 * 斗兽/竞技场势力统一规则真源。
 * 同时供 derive-arena-meta-teams.js 与 derive-arena-unit-catalog.js 消费，
 * 以 data/units/units.json 的 canonical `key` 命名空间为第一依据，
 * 避免仅靠 spritename 子串投票导致的跨势力污染。
 */

const SWARM_KEY_RE = /^诺亚\.(暴走|远古)?(基因虫|尸母|僵尸蛆)$/;
const ARK_UNIVERSITY_KEY_RE = /^大学\.诺亚(虔信者|圣战军)(\.|$)/;
const WILD_ROSE_FALLEN_CITY_KEY_RE = /^堕落城\.(街舞少女|战斗少女|掠夺少女|精锐掠夺少女)(\.|$)/;
const FALLEN_CITY_CORE_KEY_RE = /^堕落城\.(左轮|跳蚤|铁拳|杀手|Lee|绝世武圣Lee)(\.|$)/;
const SKYNET_BOT_KEYS = new Set([
    'cf6.大刀机器人',
    'cf6.大刀机器人.蛇夫座',
    'cf6.大头机器人',
    'cf6.老头机器人',
    'cf2.大机器人.坦克形态',
    '彩蛋.玩具机器人',
]);
const SKYNET_EXCLUDED_KEYS = new Set([
    '天网.旧型号机器人',
    '天网.旧型号机器人.友军',
]);
const SUPPLEMENTAL_ROSTER_UNITS = {
    '天网': [
        { type: '兵种361', minLevel: 50, maxLevel: 60, weight: 6 }, // 天网.EXUSIAI.指挥官
        { type: '兵种362', minLevel: 45, maxLevel: 60, weight: 6 }, // 天网.EXUSIAI.素体
        { type: '兵种363', minLevel: 45, maxLevel: 60, weight: 6 }, // 天网.EXUSIAI.支援型
        { type: '兵种364', minLevel: 45, maxLevel: 60, weight: 6 }, // 天网.EXUSIAI.突击型
    ],
};
const SNOW_MOUNTAIN_KEYS = new Set([
    '通缉犯.魔女',
    '通缉犯.远古魔女',
    '彩蛋.杰克霜精',
    '彩蛋.邪恶霜精',
    '彩蛋.王牌霜精',
    '彩蛋.霜精之王',
]);

const NOAH_TEXT_FALLBACK_RE = /诺亚|方舟|渗透者|克隆僵尸武士|克隆软化僵尸|改造僵尸|爆炸僵尸|蛙型仿生僵尸|克隆兽|闪6特工|地狱三头犬/;
const BANDIT_TEXT_FALLBACK_RE = /盗贼|左轮|跳蚤|铁拳|杀手|望风鸢|撕咬犬|拾荒者|异变盗贼/;
const ZOMBIE_TEXT_FALLBACK_RE = /僵尸|瘦骨男尸|尸母/;
const EXCLUDED_NOAH_ROSTER_FACTIONS = new Set([
    '天网',
    '异形',
    '亡灵/僵尸',
    '军阀势力',
    '狂野玫瑰',
    '堕落城',
    '黑铁会',
    '摇滚公园',
    '日本军',
    '波斯军',
    '不死军团',
    '雪山',
    '凤凰眷属',
    '魔神',
    '铁血',
]);

function unitFields(unit) {
    if (!unit || typeof unit !== 'object') {
        return { key: '', text: '' };
    }
    const key = String(unit.key || '').trim();
    const spritename = String(unit.spritename || '').trim();
    const name = String(unit.name || '').trim();
    return {
        key,
        text: [key, spritename, name].filter(Boolean).join('|'),
    };
}

/**
 * 判定单位是否属于诺亚/方舟系（包含 诺亚.* 与大学诺亚信徒/圣战军）。
 * @param {object} unit
 * @returns {boolean}
 */
function isNoahUnit(unit) {
    const { key, text } = unitFields(unit);
    if (key) {
        return key.startsWith('诺亚.') || ARK_UNIVERSITY_KEY_RE.test(key);
    }
    return NOAH_TEXT_FALLBACK_RE.test(text);
}

/**
 * 判定单位是否属于盗贼/堕落城匪帮体系（不得进入军阀势力/狂野玫瑰）。
 * @param {object} unit
 * @returns {boolean}
 */
function isBanditUnit(unit) {
    const { key, text } = unitFields(unit);
    if (key) {
        return (
            key.startsWith('盗贼.') ||
            key === '下水道.异变盗贼' ||
            /^堕落城\.(左轮|跳蚤|铁拳|杀手)(\.|$)/.test(key)
        );
    }
    return BANDIT_TEXT_FALLBACK_RE.test(text);
}

/**
 * 判定单位是否属于僵尸/腐尸生物（不得进入军阀势力/狂野玫瑰）。
 * @param {object} unit
 * @returns {boolean}
 */
function isZombieUnit(unit) {
    const { key, text } = unitFields(unit);
    if (key) {
        return (
            key.startsWith('僵尸.') ||
            key.startsWith('cf6.生化僵尸.') ||
            key === '下水道.瘦骨男尸' ||
            key === '下水道.骨刺僵尸' ||
            ZOMBIE_TEXT_FALLBACK_RE.test(key)
        );
    }
    return ZOMBIE_TEXT_FALLBACK_RE.test(text);
}

/**
 * 判定单位是否为旧型号机器人（不纳入天网阵营/roster）。
 * @param {object} unit
 * @returns {boolean}
 */
function isOldModelRobot(unit) {
    const { key } = unitFields(unit);
    if (key) {
        return SKYNET_EXCLUDED_KEYS.has(key);
    }
    return String(unit && unit.spritename || '').trim() === '敌人-旧型号机器人';
}

/**
 * 返回单位的规范势力归属；未纳入阵营的单位返回 null（catalog 将其标为"未归类"）。
 * 不再单独拆出"忍者"势力，所有诺亚忍者/方舟武士统一归入"方舟"。
 * @param {object} unit
 * @returns {string|null}
 */
function factionForUnit(unit) {
    const { key, text } = unitFields(unit);
    if (key) {
        return factionForKey(key);
    }
    return factionForTextFallback(text);
}

function factionForKey(key) {
    if (key.startsWith('诺亚.')) {
        return SWARM_KEY_RE.test(key) ? '虫群' : '方舟';
    }
    if (ARK_UNIVERSITY_KEY_RE.test(key)) return '方舟';
    if (key.startsWith('异形.')) return '异形';
    if (key.startsWith('铁血.')) return '铁血';
    if (SKYNET_EXCLUDED_KEYS.has(key)) return null;
    if (key.startsWith('终结者.') || key.startsWith('天网.') || SKYNET_BOT_KEYS.has(key)) {
        return '天网';
    }
    if (key.startsWith('古战场.')) {
        if (key.includes('波斯')) return '波斯军';
        if (key.includes('不死')) return '不死军团';
        return null;
    }
    if (key.startsWith('亡灵沙漠.旧日军.')) return '日本军';
    if (key.startsWith('魔神.菲尼克斯.')) return '凤凰眷属';
    if (key.startsWith('魔神.锡蒙利.') || key.startsWith('魔神.阿蒙.')) return '魔神';
    if (key.startsWith('僵尸.') || key.startsWith('cf6.生化僵尸.')) return '亡灵/僵尸';
    if (key.startsWith('下水道.')) {
        return key === '下水道.异变盗贼' ? '堕落城' : '亡灵/僵尸';
    }
    if (key.startsWith('黑铁会.') || key.startsWith('大学.黑铁会派')) return '黑铁会';
    if (key.startsWith('摇滚公园.')) return '摇滚公园';
    if (key.startsWith('女仆.')) {
        // 武装JK/战术JK为 Lv100 彩蛋单位，不拉高狂野玫瑰等级带
        if (key.startsWith('女仆.医疗女仆') || key.startsWith('女仆.狙击女仆')) {
            return '狂野玫瑰';
        }
        return null;
    }
    if (key.startsWith('堕落城.')) {
        if (WILD_ROSE_FALLEN_CITY_KEY_RE.test(key)) return '狂野玫瑰';
        if (FALLEN_CITY_CORE_KEY_RE.test(key)) return '堕落城';
        return null;
    }
    if (key.startsWith('盗贼.') || key === '第一防线.前治安官') return '堕落城';
    if (
        key.startsWith('军阀.') ||
        key.startsWith('大学.军阀派') ||
        key.startsWith('大学.军校生') ||
        key === '第一防线.制式军警犬'
    ) {
        return '军阀势力';
    }
    if (SNOW_MOUNTAIN_KEYS.has(key)) return '雪山';
    return null;
}

function factionForTextFallback(text) {
    if (!text) return null;
    if (/基因虫|尸母|僵尸蛆/.test(text)) return '虫群';
    if (NOAH_TEXT_FALLBACK_RE.test(text)) return '方舟';
    if (/异形|破胸虫|抱面虫/.test(text)) return '异形';
    if (/铁血|独狼/.test(text)) return '铁血';
    if (/终结者|天网|EXUSIAI|Archai|Malakim|Arius|原体融合生物|四脚蛇|家用机器人|二足机器人|玩具机器人/i.test(text)) {
        return '天网';
    }
    if (/波斯/.test(text)) return '波斯军';
    if (/不死亲卫|不死兽人/.test(text)) return '不死军团';
    if (/旧日军|日本小兵|日本特战|日本军官/.test(text)) return '日本军';
    if (/菲尼克斯|凤凰眷属/.test(text)) return '凤凰眷属';
    if (/锡蒙利|恶魔骑士|重盾骑士|重弓骑士|重剑骑士|巨锤骑士|盾卫骑士|火焰骑士|黑炎骑士|阿蒙/.test(text)) {
        return '魔神';
    }
    if (/异变盗贼/.test(text)) return '堕落城';
    if (/僵尸|血鼠|蛆狗|瘦骨男尸|人面蛛|鳄嘴兽人|防护服士兵/.test(text)) return '亡灵/僵尸';
    if (/黑铁|翅虎|火凤|飞刀小子|粉红头发御姐|铠甲勇士|唐装剑侠/.test(text)) return '黑铁会';
    if (/摇滚公园|双喷少女|精英战术少女/.test(text)) return '摇滚公园';
    if (/狂野玫瑰|马尾姑娘|辫子姑娘|劫掠少女|刀狙少女|医疗女仆|狙击女仆/.test(text)) return '狂野玫瑰';
    if (/盗贼|前治安官|李小龙/.test(text)) return '堕落城';
    if (/军阀|Surveyor|Gazer|Itinerant|闪流步兵|制式军警犬|牛仔/i.test(text)) return '军阀势力';
    if (/雪女|霜精/.test(text)) return '雪山';
    return null;
}

/**
 * 判定单位是否允许进入 meta_teams.json 对应势力的 roster（供堕落/爬升模式选人）。
 * 除按单位自身归属过滤外，额外强制落实各势力的纯度硬约束。
 * @param {object} unit
 * @param {string} teamFaction
 * @returns {boolean}
 */
function memberAllowedInRoster(unit, teamFaction) {
    if (!teamFaction || teamFaction === 'unknown') return false;
    const { key } = unitFields(unit);

    if (EXCLUDED_NOAH_ROSTER_FACTIONS.has(teamFaction) && isNoahUnit(unit)) {
        return false;
    }
    if ((teamFaction === '军阀势力' || teamFaction === '狂野玫瑰') &&
        (isBanditUnit(unit) || isZombieUnit(unit))) {
        return false;
    }
    if (teamFaction === '波斯军' || teamFaction === '不死军团') {
        return key ? key.startsWith('古战场.') : (factionForUnit(unit) === teamFaction);
    }

    if (teamFaction === '天网' && isOldModelRobot(unit)) {
        return false;
    }

    const uFaction = factionForUnit(unit);
    if (!uFaction || uFaction !== teamFaction) return false;

    if (teamFaction === '虫群') {
        return key ? SWARM_KEY_RE.test(key) : /基因虫|尸母|僵尸蛆/.test(unitFields(unit).text);
    }
    if (teamFaction === '狂野玫瑰' && key && (key === '女仆.武装JK' || key.startsWith('女仆.战术JK'))) {
        return false;
    }
    return true;
}

module.exports = {
    isNoahUnit,
    isBanditUnit,
    isZombieUnit,
    isOldModelRobot,
    SUPPLEMENTAL_ROSTER_UNITS,
    factionForUnit,
    memberAllowedInRoster,
};
