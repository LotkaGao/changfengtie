export interface PortalItem {
  id: string
  name: string
  url: string
  desc: string
  tag: string
  badgeText: string
  bg: string
  accent: string
  logoImage?: string
}

export const PORTAL_COLORS = [
  '#c8161d',
  '#9f1239',
  '#1d4ed8',
  '#15803d',
  '#b45309',
  '#18181b',
] as const

export const SHIZHENG_PORTALS: PortalItem[] = [
  {
    id: 'rmrb',
    name: '人民日报',
    url: 'http://paper.people.com.cn/',
    desc: '电子版头版与评论员文章，申论范文首选来源',
    tag: '评论首选',
    badgeText: '人民',
    bg: '#c8161d',
    accent: '#ffffff',
  },
  {
    id: 'rmw-opinion',
    name: '人民网 · 观点',
    url: 'http://opinion.people.com.cn/',
    desc: '人民时评、任仲平、人民论坛高频大作文素材',
    tag: '时评金句',
    badgeText: '评',
    bg: '#b91c1c',
    accent: '#ffffff',
  },
  {
    id: 'qstheory',
    name: '求是网',
    url: 'http://www.qstheory.cn/',
    desc: '权威理论文章、重要论述与顶层政策深度解读',
    tag: '理论高地',
    badgeText: '求是',
    bg: '#9f1239',
    accent: '#ffffff',
  },
  {
    id: 'xinhuanet',
    name: '新华网 · 时政',
    url: 'http://www.news.cn/politics/',
    desc: '权威时政要闻、新华时评与最新政策动态',
    tag: '时政要闻',
    badgeText: '新华',
    bg: '#1d4ed8',
    accent: '#ffffff',
  },
  {
    id: 'banyuetan',
    name: '半月谈',
    url: 'http://www.banyuetan.org/',
    desc: '基层治理、乡村振兴与民生一线深度调研报道',
    tag: '基层实务',
    badgeText: '半月',
    bg: '#dc2626',
    accent: '#ffffff',
  },
  {
    id: 'gov',
    name: '中国政府网',
    url: 'https://www.gov.cn/',
    desc: '政府工作报告、国务院政策文件与规范表述',
    tag: '政策原文',
    badgeText: '政',
    bg: '#991b1b',
    accent: '#fde68a',
  },
  {
    id: 'xuexi',
    name: '学习强国',
    url: 'https://www.xuexi.cn/',
    desc: '每日金句、重要讲话与权威时政学习合集',
    tag: '金句合集',
    badgeText: '学习',
    bg: '#d92d20',
    accent: '#ffffff',
  },
  {
    id: '12371',
    name: '共产党员网',
    url: 'https://www.12371.cn/',
    desc: '党建引领、先锋模范与基层治理学习专题',
    tag: '党建专题',
    badgeText: '党',
    bg: '#b42318',
    accent: '#fde68a',
  },
]
