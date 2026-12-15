export type FaanjyutRoleGroup = 'meta' | 'domestic' | 'external'

export const DIALECT_REGION_GROUPS = [
  '廣府／珠三角',
  '江門五邑',
  '肇慶',
  '粵西／雲浮',
  '梧州／桂東',
  '潯鬱／勾漏',
  '邕潯',
  '高陽／湛茂',
  '欽廉',
  '海南',
  '桂北／平話',
  '海外及其他',
] as const

export type DialectRegionGroup = (typeof DIALECT_REGION_GROUPS)[number]

export const LANGUAGE_FAMILY_GROUPS = [
  '漢語方言及古音',
  '藏緬語族',
  '壯侗語族',
  '苗瑤語族',
  '南亞語系',
  '南島及其他',
] as const

export type LanguageFamilyGroup = (typeof LANGUAGE_FAMILY_GROUPS)[number]

export const METADATA_SUBGROUPS = [
  '核心資訊',
  '字頭與構詞',
  '詞場分類',
  '構擬與語法',
  '舊表附注',
] as const

export interface MetadataColumnMeta {
  displayLabel: string
  subGroup: (typeof METADATA_SUBGROUPS)[number]
  order: number
}

export const METADATA_COLUMN_META: Record<string, MetadataColumnMeta> = {
  CZ: { displayLabel: '釋義', subGroup: '核心資訊', order: 1 },
  K: { displayLabel: '代表字', subGroup: '核心資訊', order: 2 },
  A: { displayLabel: '綜合音', subGroup: '核心資訊', order: 3 },
  I: { displayLabel: '行標記', subGroup: '核心資訊', order: 4 },
  DQ: { displayLabel: '詞頭', subGroup: '字頭與構詞', order: 5 },
  J: { displayLabel: '讀音字頭', subGroup: '字頭與構詞', order: 6 },
  M: { displayLabel: '拆字', subGroup: '字頭與構詞', order: 7 },
  DS: { displayLabel: '轉指', subGroup: '字頭與構詞', order: 8 },
  DI: { displayLabel: '大類', subGroup: '詞場分類', order: 9 },
  DJ: { displayLabel: '中類', subGroup: '詞場分類', order: 10 },
  DK: { displayLabel: '小類', subGroup: '詞場分類', order: 11 },
  F: { displayLabel: '構擬', subGroup: '構擬與語法', order: 12 },
  G: { displayLabel: '構擬來源', subGroup: '構擬與語法', order: 13 },
  DD: { displayLabel: '語法', subGroup: '構擬與語法', order: 14 },
  DP: { displayLabel: '語體', subGroup: '構擬與語法', order: 15 },
  DF: { displayLabel: '古源', subGroup: '舊表附注', order: 16 },
  DG: { displayLabel: '古源音', subGroup: '舊表附注', order: 17 },
  DH: { displayLabel: '古源義', subGroup: '舊表附注', order: 18 },
  DL: { displayLabel: '舊例', subGroup: '舊表附注', order: 19 },
  DM: { displayLabel: '舊例音', subGroup: '舊表附注', order: 20 },
  DN: { displayLabel: '舊例義', subGroup: '舊表附注', order: 21 },
}

const DIALECT_REGION_MAP: Record<string, DialectRegionGroup> = {
  guangzhou: '廣府／珠三角',
  hongkong: '廣府／珠三角',
  macau: '廣府／珠三角',
  conghua_lvtianfentian: '廣府／珠三角',
  qingyuan: '廣府／珠三角',
  qingxin: '廣府／珠三角',
  nanhai_shatou: '廣府／珠三角',
  panyu_nansha: '廣府／珠三角',
  foshan: '廣府／珠三角',
  shunde: '廣府／珠三角',
  zhongshan: '廣府／珠三角',
  zhongshan_xiaolan: '廣府／珠三角',
  zhongshan_shiqi: '廣府／珠三角',
  sanshui: '廣府／珠三角',
  zengcheng_xishanxinwei: '廣府／珠三角',
  baiyun_banghuzhenhu: '廣府／珠三角',
  dongguan: '廣府／珠三角',
  dongguan_tangjiao: '廣府／珠三角',
  dongguan_huangmaling: '廣府／珠三角',
  zhuhai: '廣府／珠三角',
  zhuhai_doumen: '廣府／珠三角',
  shenzhen: '廣府／珠三角',
  liannan_zhaigang: '廣府／珠三角',
  shaoguan: '廣府／珠三角',
  duanzhou: '肇慶',
  dinghu_pucao: '肇慶',
  zhaoqing: '肇慶',
  sihui: '肇慶',
  guangning: '肇慶',
  huaiji_huaicheng: '肇慶',
  huaiji_lengkeng: '肇慶',
  fengkai_kaijian: '肇慶',
  deqing: '肇慶',
  fengkai_fengchuan: '肇慶',
  jiangmen: '江門五邑',
  jiangmen_shuinan: '江門五邑',
  jiangmen_xuding: '江門五邑',
  jiangmen_beijie: '江門五邑',
  jiangmen_hetang: '江門五邑',
  jiangmen_danzao: '江門五邑',
  jiangmen_huangzhuang: '江門五邑',
  jiangmen_mayuan: '江門五邑',
  jiangmen_baisha: '江門五邑',
  jiangmen_jiaotou: '江門五邑',
  xinhui: '江門五邑',
  xinhui_huicheng: '江門五邑',
  xinhui_siqian: '江門五邑',
  xinhui_tianhu: '江門五邑',
  xinhui_luokeng: '江門五邑',
  taishan: '江門五邑',
  taishan_dajiang: '江門五邑',
  taishan_taicheng: '江門五邑',
  taishan_doushan: '江門五邑',
  kaiping: '江門五邑',
  kaiping_magang: '江門五邑',
  kaiping_chikan: '江門五邑',
  kaiping_cangcheng: '江門五邑',
  kaiping_changsha: '江門五邑',
  kaiping_shatang: '江門五邑',
  enping: '江門五邑',
  enping_encheng: '江門五邑',
  enping_jiangzhou: '江門五邑',
  heshan: '江門五邑',
  heshan_shaping: '江門五邑',
  heshan_longkou: '江門五邑',
  heshan_yayao: '江門五邑',
  xinxing: '粵西／雲浮',
  yangchun_songbai: '粵西／雲浮',
  yunan: '粵西／雲浮',
  luoding: '粵西／雲浮',
  luoding_chuanbu: '粵西／雲浮',
  yunfu: '粵西／雲浮',
  cangwu_shiqiao: '梧州／桂東',
  wuzhou: '梧州／桂東',
  wuzhou_rongxu: '梧州／桂東',
  wuzhou_fudian: '梧州／桂東',
  mengshan: '梧州／桂東',
  mengshan_chentang: '梧州／桂東',
  cenxi: '梧州／桂東',
  tengxian_lingjing: '梧州／桂東',
  tengxian_tandongzhonghe: '梧州／桂東',
  hezhou: '梧州／桂東',
  guiping: '潯鬱／勾漏',
  guiping_danjia: '潯鬱／勾漏',
  guiping_jintian: '潯鬱／勾漏',
  guiping_jiangkou: '潯鬱／勾漏',
  guiping_xunwang: '潯鬱／勾漏',
  guiping_mugen: '潯鬱／勾漏',
  pingnan: '潯鬱／勾漏',
  xiangzhou: '潯鬱／勾漏',
  xiangzhou_shilong: '潯鬱／勾漏',
  guigang: '潯鬱／勾漏',
  guigang_jieli: '潯鬱／勾漏',
  guigang_shika: '潯鬱／勾漏',
  xingye_shanxin: '潯鬱／勾漏',
  bobai_shuiming: '潯鬱／勾漏',
  yulin: '潯鬱／勾漏',
  yulin_datang: '潯鬱／勾漏',
  luchuan_mapo: '潯鬱／勾漏',
  beiliu: '潯鬱／勾漏',
  beiliu_liumadawang: '潯鬱／勾漏',
  rongxian: '潯鬱／勾漏',
  rongxian_shitou: '潯鬱／勾漏',
  rongxian_ziliang: '潯鬱／勾漏',
  wudong: '潯鬱／勾漏',
  xinxu: '邕潯',
  yongning: '邕潯',
  nanning: '邕潯',
  nanning_tingzi: '邕潯',
  hengxian: '邕潯',
  hengzhou: '邕潯',
  binyang: '邕潯',
  baise_youjiang: '邕潯',
  longzhou: '邕潯',
  hekou: '邕潯',
  yizhou: '桂北／平話',
  rongshui: '桂北／平話',
  rongan_changan: '桂北／平話',
  sanjiang_guyi: '桂北／平話',
  sanjiang_guyihuangpai: '桂北／平話',
  sanjiang_chengcun: '桂北／平話',
  yangshuo_xingpingxinganzhou: '桂北／平話',
  lingui_wutong: '桂北／平話',
  lingui_huangsha: '桂北／平話',
  lingui_yining: '桂北／平話',
  yangjiang: '高陽／湛茂',
  yangchun_heshui: '高陽／湛茂',
  yangchun_tanshui: '高陽／湛茂',
  yangchun_shuangjiao: '高陽／湛茂',
  yangchun_hekou: '高陽／湛茂',
  yangdong: '高陽／湛茂',
  maoming: '高陽／湛茂',
  maoming_malan: '高陽／湛茂',
  gaozhou: '高陽／湛茂',
  gaozhou_xieji: '高陽／湛茂',
  suixi_suicheng: '高陽／湛茂',
  suixi_caotan: '高陽／湛茂',
  zhanjiang: '高陽／湛茂',
  zhanjiang_potou: '高陽／湛茂',
  wuchuan: '高陽／湛茂',
  huazhou_xiajiang: '高陽／湛茂',
  huazhou_shangjiang: '高陽／湛茂',
  beihai: '欽廉',
  beihai_yingpan: '欽廉',
  beihai_haibianhua: '欽廉',
  qinzhou: '欽廉',
  xinli: '欽廉',
  fangchenggang: '欽廉',
  haining_hehui: '欽廉',
  lingshan: '欽廉',
  lingshan_taiping: '欽廉',
  xiaojiang_fuwang: '欽廉',
  pubei_fuwang: '欽廉',
  lianzhou: '欽廉',
  lianjiang_hailaohua: '欽廉',
  sanya_maihua: '海南',
  danzhou: '海南',
}

const LANGUAGE_FAMILY_MAP: Record<string, LanguageFamilyGroup> = {
  och: '漢語方言及古音',
  yizhang_liudu: '漢語方言及古音',
  dongjiang: '漢語方言及古音',
  rucheng: '漢語方言及古音',
  hak: '漢語方言及古音',
  min: '漢語方言及古音',
  gan: '漢語方言及古音',
  xiang: '漢語方言及古音',
  wu: '漢語方言及古音',
  guiliu_mandarin: '漢語方言及古音',
  southwestern_mandarin_other: '漢語方言及古音',
  central_plains_mandarin: '漢語方言及古音',
  mandarin_other: '漢語方言及古音',
  jin: '漢語方言及古音',
  tibeto_qiangic: '藏緬語族',
  burmish_loloish: '藏緬語族',
  sal: '藏緬語族',
  proto_tai: '壯侗語族',
  northern_tai: '壯侗語族',
  central_tai: '壯侗語族',
  southwestern_tai: '壯侗語族',
  hlai_lingao: '壯侗語族',
  hlai: '壯侗語族',
  kra: '壯侗語族',
  kam_sui: '壯侗語族',
  biao_lakkia: '壯侗語族',
  kam_tai_other: '壯侗語族',
  hmong_mien: '苗瑤語族',
  proto_austroasiatic: '南亞語系',
  proto_vietic: '南亞語系',
  vietic: '南亞語系',
  mang: '南亞語系',
  vietic_other: '南亞語系',
  katuic: '南亞語系',
  bahnaric: '南亞語系',
  khm: '南亞語系',
  palaungic: '南亞語系',
  khasic: '南亞語系',
  khmuic: '南亞語系',
  monic: '南亞語系',
  austroasiatic_other: '南亞語系',
  proto_austronesian: '南島及其他',
  austronesian: '南島及其他',
  japonic: '南島及其他',
  eng: '南島及其他',
  western_romance: '南島及其他',
}

export function getDialectRegionGroup(dialectId?: string): DialectRegionGroup {
  if (!dialectId) return '海外及其他'
  return DIALECT_REGION_MAP[dialectId] ?? '海外及其他'
}

export function getLanguageFamilyGroup(languageCode?: string): LanguageFamilyGroup {
  if (!languageCode) return '南島及其他'
  return LANGUAGE_FAMILY_MAP[languageCode] ?? '南島及其他'
}

const metadataAliases: Record<string, string[]> = {
  J: ['訓讀字頭'], M: ['IDS', '表意文字描述序列'], DP: ['俗/常', '俗／常'],
  DQ: ['字頭'], CZ: ['完整釋義'], I: ['標記'], DS: ['導向'], DD: ['語法標記'],
  F: ['原始粵語擬構'], G: ['原始粵語擬構來源'],
  DF: ['錔', '詞源'], DG: ['音', '詞源音'], DH: ['義', '詞源義'],
  DL: ['例', '例詞'], DM: ['例音', '例詞音'], DN: ['例義', '例詞義'],
}

export function resolveFaanjyutColumnMeta(column: {
  label: string
  sourceRole: string
  sourceColumnLetter?: string
  dialectId?: string
  languageCode?: string
}): {
  displayLabel: string
  roleGroup: FaanjyutRoleGroup
  subGroup: string
  groupOrder: number
  aliases: string[]
} {
  const meta = column.sourceColumnLetter ? METADATA_COLUMN_META[column.sourceColumnLetter] : undefined
  if (meta) {
    return {
      displayLabel: meta.displayLabel,
      aliases: metadataAliases[column.sourceColumnLetter!] ?? [],
      roleGroup: 'meta',
      subGroup: meta.subGroup,
      groupOrder: meta.order,
    }
  }
  if (column.sourceRole === 'external') {
    const subGroup = getLanguageFamilyGroup(column.languageCode)
    return {
      displayLabel: column.label,
      aliases: [],
      roleGroup: 'external',
      subGroup,
      groupOrder: 200 + LANGUAGE_FAMILY_GROUPS.indexOf(subGroup),
    }
  }
  if (column.sourceRole === 'domestic') {
    const subGroup = getDialectRegionGroup(column.dialectId)
    return {
      displayLabel: column.label,
      aliases: [],
      roleGroup: 'domestic',
      subGroup,
      groupOrder: 100 + DIALECT_REGION_GROUPS.indexOf(subGroup),
    }
  }
  return {
    displayLabel: column.label,
    aliases: [],
    roleGroup: 'meta',
    subGroup: '舊表附注',
    groupOrder: 50,
  }
}
