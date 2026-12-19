import { VSPO_MEMBERS } from '../../src/data/vspoMembers.js';

const MEMBER_ALIASES = {
  'kaga-sumire': ['花芽すみれ', 'すみれ', 'すーちゃん', 'すみー', 'kaga sumire'],
  'kaga-nazuna': ['花芽なずな', 'なずな', 'なずぴ', 'kaga nazuna'],
  'kogara-toto': ['小雀とと', 'ととち', 'kogara toto'],
  'ichinose-uruha': ['一ノ瀬うるは', '一ノ瀬', 'うるは', 'のせさん', 'うーちゃん', 'ichinose uruha'],
  'kurumi-noa': ['胡桃のあ', 'のあちゃん', 'くーちゃん', 'kurumi noa'],
  'tosaki-mimi': ['兎咲ミミ', 'みみたや', 'ミミちゃん', 'tosaki mimi'],
  'asumi-sena': ['空澄セナ', 'あすみ', 'せなちゃん', 'セナちゃん', 'asumi sena'],
  'tachibana-hinano': ['橘ひなの', 'ひなの', 'ひなーの', 'tachibana hinano'],
  'hanabusa-lisa': ['英リサ', 'はなぶさ', 'リサちゃん', 'hanabusa lisa'],
  'kisaragi-ren': ['如月れん', 'きさらぎ', 'れんくん', 'kisaragi ren'],
  'kaminari-qpi': ['神成きゅぴ', 'きゅぴ', 'かみなり', 'kaminari qpi'],
  'yakumo-beni': ['八雲べに', 'やくも', 'べに様', 'べにちゃん', 'yakumo beni'],
  'aizawa-ema': ['藍沢エマ', 'あいざわ', 'えまたそ', 'エマちゃん', 'aizawa ema'],
  'shinomiya-runa': ['紫宮るな', 'しのみや', '紫宮', 'るなちゃん', 'shinomiya runa'],
  'nekota-tsuna': ['猫汰つな', 'ねこた', 'つなちゃん', 'nekota tsuna'],
  'shiranami-ramune': ['白波らむね', 'しらなみ', 'らむね', 'らむち', 'shiranami ramune'],
  'komori-met': ['小森めと', 'こもり', 'めっさん', 'めとちゃん', 'komori met'],
  'yumeno-akari': ['夢野あかり', 'あかりん', 'ゆめの', 'yumeno akari'],
  'yano-kuromu': ['夜乃くろむ', 'くろむ', 'くろむん', 'yano kuromu'],
  'tsumugi-kokage': ['紡木こかげ', 'つむぎ', 'こかげ', 'tsumugi kokage'],
  'sendo-yuuhi': ['千燈ゆうひ', 'せんどう', 'ゆうひ', 'sendo yuuhi'],
  'choya-hanabi': ['蝶屋はなび', 'ちょうや', 'はなび', 'choya hanabi'],
  'amayui-moka': ['甘結もか', 'あまゆい', 'もかちゃん', 'amayui moka'],
  'ginjou-saine': ['銀城サイネ', 'ぎんじょう', 'サイネ', 'ginjou saine'],
  'tatsumaki-chise': ['龍巻ちせ', 'たつまき', 'ちせ', 'tatsumaki chise'],
};

const MAX_DESCRIPTION_MEMBERS = 6;
const BOILERPLATE_SECTION_PATTERN = /(?:ぶいすぽっ?！?\s*メンバー|所属メンバー|メンバー一覧|▼\s*メンバー)[\s\S]*$/i;

/**
 * 依據影片標題、說明與 Holodex mentions 自動識別登場的ぶいすぽっ！成員 ID。
 * 若標題與 mentions 已命中成員，不再掃描說明欄以免被頻道公版全員名單汙染。
 */
export function matchVspoMembers({ title = '', description = '', mentions = [] } = {}) {
  const matched = new Set();
  const mentionText = mentions
    .map((m) => `${m?.name || ''} ${m?.english_name || ''}`)
    .join(' ');
  const primaryText = `${title} ${mentionText}`;
  const primaryLower = primaryText.toLowerCase();

  for (const member of VSPO_MEMBERS) {
    const aliases = MEMBER_ALIASES[member.id] || [member.name];
    if (
      aliases.some((alias) =>
        /^[a-z0-9\s-]+$/i.test(alias) ? primaryLower.includes(alias.toLowerCase()) : primaryText.includes(alias)
      )
    ) {
      matched.add(member.id);
    }
  }

  if (matched.size === 0 && description) {
    const cleanedDescription = description.replace(BOILERPLATE_SECTION_PATTERN, '');
    const descMatches = VSPO_MEMBERS.filter((member) =>
      cleanedDescription.includes(member.name)
    ).map((member) => member.id);

    if (descMatches.length > 0 && descMatches.length <= MAX_DESCRIPTION_MEMBERS) {
      for (const id of descMatches) {
        matched.add(id);
      }
    }
  }

  return [...matched];
}

/**
 * 解析 ISO 8601 影片長度（如 PT4M18S）為 MM:SS，並回傳總秒數。
 */
export function parseIsoDuration(isoDuration = '') {
  const match = isoDuration.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!match) {
    return { formatted: '03:00', seconds: 180 };
  }
  const hours = Number(match[1] || 0);
  const minutes = Number(match[2] || 0);
  const seconds = Number(match[3] || 0);
  const totalSeconds = hours * 3600 + minutes * 60 + seconds;

  const displayMin = hours * 60 + minutes;
  const formatted = `${String(displayMin).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  return { formatted, seconds: totalSeconds };
}

export function formatSecondsDuration(totalSeconds = 180) {
  const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
