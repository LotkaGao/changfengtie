<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  Type,
  Droplets,
  Printer,
  Download,
  BookmarkPlus,
  Check,
  Eraser,
  IndentIncrease,
  AlignCenter,
  Plus,
  ChevronLeft,
  ChevronRight,
  Trash2,
  X,
  ArrowUpRight,
  ImagePlus,
  Upload,
  Lock,
  Unlock,
  RotateCcw,
  Loader2,
  FileText,
  Search,
  Shuffle,
  Star,
  HelpCircle,
  ChevronDown,
  CornerDownLeft,
  Settings,
} from 'lucide-vue-next'
import {
  GRID_STROKES,
  GRID_THEMES,
  layoutShenlun,
  layoutShenlunArticle,
  sanitizeShenlunText,
  SHENLUN,
  type GridTheme,
  type PageMode,
  type ShenlunLayoutResult,
} from './core/shenlunLayout'
import {
  buildCenteredLabelPath,
  buildLeftAlignedLabelPath,
  buildRightAlignedLabelPath,
  extractCharOutlines,
  FONTS,
  isFontLoaded,
  loadFont,
  registerCustomFont,
  removeCustomFont,
  restoreCustomFonts,
  type FontId,
  type FontLoadStage,
  type FontOption,
} from './core/fontOutlines'
import {
  MATERIAL_CATEGORIES,
  SHENLUN_MATERIALS,
  type ShenlunMaterial,
} from './data/materials'
import { PORTAL_COLORS, SHIZHENG_PORTALS, type PortalItem } from './data/portals'
import {
  trackCopybookGenerated,
  trackEvent,
  trackExportSuccess,
  trackMaterialUsed,
  trackStartEdit,
  trackVisit,
} from './core/analytics'
import { buildStoreZip } from './core/zipStore'
import PdfWorker from './core/pdf.worker?worker'

type LeftTool = 'font' | 'ink' | 'export'
type RightTab = 'content' | 'drafts' | 'library' | 'portals'
type DrawDir = 'none' | 'right' | 'left'

const DRAFT_STORAGE_KEY = 'shenlun.v1.draft'
const SAVED_DRAFTS_STORAGE_KEY = 'shenlun.v1.savedDrafts'
const HINTS_STORAGE_KEY = 'shenlun.v1.hints'
const PORTALS_STORAGE_KEY = 'shenlun.v1.portals'
const FONT_ORDER_STORAGE_KEY = 'shenlun.v1.fontOrder'
const FONT_HIDDEN_STORAGE_KEY = 'shenlun.v1.hiddenFonts'
const INK_DEFAULT_STORAGE_KEY = 'shenlun.v1.inkDefault'
const FAV_MATERIALS_STORAGE_KEY = 'shenlun.v1.favMaterials'
const PRACTICED_MATERIALS_STORAGE_KEY = 'shenlun.v1.practicedMaterials'
const ONBOARDING_STORAGE_KEY = 'shenlun.v1.onboardingDone'
const PDF_EXPORT_COUNT_STORAGE_KEY = 'shenlun.v1.pdfExportCount'

const ONBOARDING_SAMPLE_TEXT = `　　治国有常，利民为本。民生无小事，枝叶总关情。
　　把群众的急难愁盼放在心上，以绣花功夫做细做实每一项民生服务，字里行间皆是担当。`

interface ArticleItem {
  id: number
  title?: string
  text: string
  extraBlankPages: number
  keywords?: string
  credit?: string
}

interface SavedDraftItem {
  id: string
  title: string
  preview: string
  articles: ArticleItem[]
  currentIndex: number
  font: FontId
  ink: number
  gridTheme: GridTheme
  pageCount: number
  charCount: number
  savedAt: number
}

function loadSavedDraftList(): SavedDraftItem[] {
  try {
    const raw = localStorage.getItem(SAVED_DRAFTS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is SavedDraftItem =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        typeof item.title === 'string' &&
        Array.isArray(item.articles) &&
        item.articles.length > 0,
    )
  } catch {
    return []
  }
}

interface SheetView {
  articleIndex: number
  articleId: number
  pageInArticle: number
  articlePageCount: number
  isExtraBlank: boolean
  articleTotalUsedCells: number
  headerKeywordsLabel: string
  creditLabel: string
  doc: ShenlunLayoutResult
}

function formatKeywordsHeader(raw?: string): string {
  const cleaned = String(raw || '')
    .replace(/^关键词[：:]\s*/, '')
    .trim()
  if (!cleaned) return ''
  const parts = cleaned
    .split(/[、，,;；·|\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  if (!parts.length) return ''
  return `关键词：${parts.join(' · ')}`
}

function loadSavedDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_STORAGE_KEY)
    if (!raw) return null
    const data = JSON.parse(raw)
    if (!data || !Array.isArray(data.articles) || data.articles.length === 0) return null
    const validArticles: ArticleItem[] = data.articles
      .filter((a: unknown): a is ArticleItem => {
        if (!a || typeof a !== 'object') return false
        const item = a as Record<string, unknown>
        return typeof item.text === 'string'
      })
      .map((a: ArticleItem, i: number) => ({
        id: typeof a.id === 'number' && Number.isFinite(a.id) ? a.id : i + 1,
        title: typeof a.title === 'string' ? a.title.slice(0, 60) : '',
        text: a.text.slice(0, 50000),
        extraBlankPages:
          typeof a.extraBlankPages === 'number' && a.extraBlankPages >= 0 && a.extraBlankPages <= 10
            ? Math.floor(a.extraBlankPages)
            : 0,
        keywords: typeof a.keywords === 'string' ? a.keywords.slice(0, 120) : '',
        credit: typeof a.credit === 'string' ? a.credit.slice(0, 60) : '',
      }))
    if (!validArticles.length) return null
    const savedFont =
      typeof data.currentFont === 'string' &&
      (FONTS.some((f) => f.id === data.currentFont) || data.currentFont.startsWith('custom-'))
        ? (data.currentFont as FontId)
        : 'maoken'
    const validInk =
      typeof data.ink === 'number' && data.ink >= 15 && data.ink <= 85 ? Math.round(data.ink) : 32
    const validTheme: GridTheme = data.gridTheme === 'mono' ? 'mono' : 'red'
    const validIdx =
      typeof data.currentIndex === 'number' && data.currentIndex >= 0 ? Math.floor(data.currentIndex) : 0
    return {
      articles: validArticles,
      currentIndex: validIdx,
      currentFont: savedFont,
      ink: validInk,
      gridTheme: validTheme,
    }
  } catch {
    return null
  }
}

function loadSavedHints() {
  try {
    const raw = localStorage.getItem(HINTS_STORAGE_KEY)
    if (!raw) return { visitedPaper: false, usedEdge: false }
    const parsed = JSON.parse(raw)
    return {
      visitedPaper: Boolean(parsed?.visitedPaper),
      usedEdge: Boolean(parsed?.usedEdge),
    }
  } catch {
    return { visitedPaper: false, usedEdge: false }
  }
}

interface InkDefaultSetting {
  ink: number
  gridTheme: GridTheme
}

function loadInkDefault(): InkDefaultSetting | null {
  try {
    const raw = localStorage.getItem(INK_DEFAULT_STORAGE_KEY)
    if (!raw) return null
    const data = JSON.parse(raw)
    if (
      typeof data?.ink === 'number' &&
      data.ink >= 15 &&
      data.ink <= 85 &&
      (data.gridTheme === 'red' || data.gridTheme === 'mono')
    ) {
      return { ink: Math.round(data.ink), gridTheme: data.gridTheme }
    }
    return null
  } catch {
    return null
  }
}

const initialDraft = loadSavedDraft()
const initialHints = loadSavedHints()
const lockedInkDefault = ref<InkDefaultSetting | null>(loadInkDefault())

let nextArticleId = 2
// 每次打开网页始终呈现干净空白的申论纸（已保存草稿可在「草稿」书签随时载入）
const articles = ref<ArticleItem[]>([{ id: 1, text: '', extraBlankPages: 0 }])
const currentIndex = ref(0)

const started = ref(false)
const introDismissed = ref(false)
const activeLeftTool = ref<LeftTool | null>(null)
const desktopSettingsOpen = ref(false)
const mobileRightOpen = ref(false)
const activeRightTab = ref<RightTab>('content')
const selectedCategory = ref<string>('全部')
const materialSearch = ref('')
const expandedMaterialId = ref<string | null>(null)
const favoriteMaterialIds = ref<string[]>(loadSavedStringArray(FAV_MATERIALS_STORAGE_KEY))
const practicedMaterialIds = ref<string[]>(loadSavedStringArray(PRACTICED_MATERIALS_STORAGE_KEY))
const pendingSavedCustomFont =
  initialDraft?.currentFont?.startsWith('custom-') ? initialDraft.currentFont : null
const currentFont = ref<FontId>(
  pendingSavedCustomFont ? 'maoken' : (initialDraft?.currentFont ?? 'maoken'),
)
function loadSavedStringArray(key: string): string[] {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

const customFonts = ref<FontOption[]>([])
const fontOrder = ref<string[]>(loadSavedStringArray(FONT_ORDER_STORAGE_KEY))
const hiddenBuiltInFonts = ref<string[]>(loadSavedStringArray(FONT_HIDDEN_STORAGE_KEY))
const revealedFontId = ref<FontId | null>(null)
const savedDrafts = ref<SavedDraftItem[]>(loadSavedDraftList())
const revealedDraftId = ref<string | null>(null)
const draftSavedFeedback = ref(false)
let draftFeedbackTimer: ReturnType<typeof setTimeout> | null = null

interface ConfirmDialogState {
  title: string
  message: string
  confirmText?: string
  onConfirm: () => void
}

const confirmDialog = ref<ConfirmDialogState | null>(null)

function openConfirmDialog(state: ConfirmDialogState) {
  confirmDialog.value = state
}

function closeConfirmDialog() {
  confirmDialog.value = null
}

function handleConfirmDialogOk() {
  const fn = confirmDialog.value?.onConfirm
  confirmDialog.value = null
  fn?.()
}
const draggingFontId = ref<FontId | null>(null)
const fontUploadError = ref('')
const fontUploading = ref(false)
const fontLoading = ref(false)
const fontProgress = ref(100)
const fontLoadStage = ref<FontLoadStage>('done')

const allFonts = computed<FontOption[]>(() => {
  const builtIns = FONTS.filter((f) => !hiddenBuiltInFonts.value.includes(f.id))
  const pool = [...customFonts.value, ...builtIns]
  const orderMap = new Map<string, number>()
  fontOrder.value.forEach((id, idx) => orderMap.set(id, idx))
  return pool.sort((a, b) => {
    const ia = orderMap.has(a.id) ? orderMap.get(a.id)! : Number.MAX_SAFE_INTEGER
    const ib = orderMap.has(b.id) ? orderMap.get(b.id)! : Number.MAX_SAFE_INTEGER
    return ia - ib
  })
})

watch(
  fontOrder,
  (list) => {
    try {
      localStorage.setItem(FONT_ORDER_STORAGE_KEY, JSON.stringify(list))
    } catch {
      // 忽略存储限制
    }
  },
  { deep: true },
)

watch(
  hiddenBuiltInFonts,
  (list) => {
    try {
      localStorage.setItem(FONT_HIDDEN_STORAGE_KEY, JSON.stringify(list))
    } catch {
      // 忽略存储限制
    }
  },
  { deep: true },
)
const ink = ref(initialDraft?.ink ?? lockedInkDefault.value?.ink ?? 32)
const gridTheme = ref<GridTheme>(
  initialDraft?.gridTheme ?? lockedInkDefault.value?.gridTheme ?? 'red',
)

const isCurrentInkLocked = computed(
  () =>
    lockedInkDefault.value !== null &&
    lockedInkDefault.value.ink === ink.value &&
    lockedInkDefault.value.gridTheme === gridTheme.value,
)

function toggleLockInkDefault() {
  if (isCurrentInkLocked.value) {
    lockedInkDefault.value = null
    try {
      localStorage.removeItem(INK_DEFAULT_STORAGE_KEY)
    } catch {
      // 忽略存储限制
    }
    return
  }
  const next: InkDefaultSetting = { ink: ink.value, gridTheme: gridTheme.value }
  lockedInkDefault.value = next
  try {
    localStorage.setItem(INK_DEFAULT_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // 忽略存储限制
  }
}
const hasVisitedPaper = ref(initialHints.visitedPaper)
const hasUsedEdge = ref(initialHints.usedEdge)

function loadOnboardingDone(): boolean {
  try {
    return localStorage.getItem(ONBOARDING_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

function loadPdfExportCount(): number {
  try {
    const raw = localStorage.getItem(PDF_EXPORT_COUNT_STORAGE_KEY)
    const num = raw ? Number.parseInt(raw, 10) : 0
    return Number.isFinite(num) && num >= 0 ? num : 0
  } catch {
    return 0
  }
}

const onboardingDone = ref<boolean>(loadOnboardingDone())
const pdfExportCount = ref<number>(loadPdfExportCount())
const showStandaloneGuideEntry = computed(() => pdfExportCount.value < 2)
const brandMenuOpen = ref(false)
const tourActive = ref(false)
const tourStep = ref(0)
const tourRect = ref<{ top: number; left: number; width: number; height: number } | null>(null)
const tourViewport = ref({
  w: typeof window !== 'undefined' ? window.innerWidth : 1280,
  h: typeof window !== 'undefined' ? window.innerHeight : 800,
})
let tourTimer: ReturnType<typeof setTimeout> | null = null

const tourSteps = [
  {
    key: 'content',
    title: '写文稿，或一键选范文',
    desktopDesc:
      '在此输入或粘贴申论内容，超 600 字自动续页；左侧书签可随时切换「草稿」「拾萃」范文与「时评」。',
    mobileDesc: '点击「文稿」粘贴内容或套用「拾萃」范文，超 600 字自动续页，草稿随时保存。',
  },
  {
    key: 'style',
    title: '换字体，调描红深浅',
    desktopDesc:
      '支持切换手写体或上传本地 TTF 字体，自由调节描红浓度与红/黑格线，可固定为默认设置。',
    mobileDesc:
      '点击「字体」和「描红」，可切换手写体、上传本地字体，调节描红浓度与红/黑格线。',
  },
  {
    key: 'export',
    title: '导出 1:1 矢量 PDF',
    desktopDesc:
      '国考标准 25×24 格，支持导出 PDF / 高清 PNG 或直接打印；打印时请选 A4 纸与 100% 实际大小。',
    mobileDesc:
      '点击「导出」生成国考标准 1:1 矢量 PDF 或高清 PNG，打印时选 A4 纸 100% 实际大小即可。',
  },
] as const

const currentTourMeta = computed(() => {
  const step = tourSteps[tourStep.value] ?? tourSteps[0]
  const isMobile = tourViewport.value.w <= 768
  return {
    title: step.title,
    desc: isMobile ? step.mobileDesc : step.desktopDesc,
  }
})

const tourSpotlightStyle = computed(() => {
  const r = tourRect.value
  if (!r) return null
  const pad = 6
  return {
    top: `${Math.max(4, r.top - pad)}px`,
    left: `${Math.max(4, r.left - pad)}px`,
    width: `${r.width + pad * 2}px`,
    height: `${r.height + pad * 2}px`,
  }
})

const tourPopoverStyle = computed(() => {
  const vw = tourViewport.value.w
  const vh = tourViewport.value.h
  const isMobile = vw <= 768
  const cardW = Math.min(300, vw - 28)
  const r = tourRect.value

  if (!r) {
    return {
      width: `${cardW}px`,
      left: `${Math.round((vw - cardW) / 2)}px`,
      top: `${Math.round(vh * 0.34)}px`,
    }
  }

  if (isMobile) {
    const center = r.left + r.width / 2
    const left = Math.max(14, Math.min(vw - cardW - 14, Math.round(center - cardW / 2)))
    const bottom = Math.max(88, Math.round(vh - r.top + 18))
    return {
      width: `${cardW}px`,
      left: `${left}px`,
      bottom: `${bottom}px`,
    }
  }

  // 桌面端：第 1 步在右侧面板左侧弹出；第 2、3 步在左侧工具栏右侧弹出
  if (tourStep.value === 0) {
    const left = Math.max(16, Math.round(r.left - cardW - 22))
    const top = Math.max(24, Math.min(vh - 230, Math.round(r.top + 72)))
    return {
      width: `${cardW}px`,
      left: `${left}px`,
      top: `${top}px`,
    }
  }

  const left = Math.min(vw - cardW - 16, Math.round(r.left + r.width + 22))
  const top = Math.max(24, Math.min(vh - 230, Math.round(r.top + r.height / 2 - 90)))
  return {
    width: `${cardW}px`,
    left: `${left}px`,
    top: `${top}px`,
  }
})

function computeUnionRect(selectors: string[]) {
  const rects = selectors
    .map((sel) => document.querySelector<HTMLElement>(sel)?.getBoundingClientRect())
    .filter((rect): rect is DOMRect => Boolean(rect && rect.width > 0 && rect.height > 0))
  if (!rects.length) return null
  const top = Math.min(...rects.map((r) => r.top))
  const left = Math.min(...rects.map((r) => r.left))
  const right = Math.max(...rects.map((r) => r.right))
  const bottom = Math.max(...rects.map((r) => r.bottom))
  return { top, left, width: right - left, height: bottom - top }
}

function updateTourRect() {
  if (!tourActive.value || typeof window === 'undefined') return
  tourViewport.value = { w: window.innerWidth, h: window.innerHeight }
  const isMobile = window.innerWidth <= 768
  const stepKey = tourSteps[tourStep.value]?.key

  if (stepKey === 'content') {
    tourRect.value = computeUnionRect([
      isMobile ? '[data-tour="mobile-content"]' : '[data-tour="desktop-content"]',
    ])
  } else if (stepKey === 'style') {
    tourRect.value = computeUnionRect(
      isMobile
        ? ['[data-tour="mobile-font"]', '[data-tour="mobile-ink"]']
        : ['[data-tour="desktop-font"]', '[data-tour="desktop-ink"]'],
    )
  } else {
    tourRect.value = computeUnionRect([
      isMobile ? '[data-tour="mobile-export"]' : '[data-tour="desktop-export"]',
    ])
  }
}

function markOnboardingDone() {
  if (onboardingDone.value) return
  onboardingDone.value = true
  try {
    localStorage.setItem(ONBOARDING_STORAGE_KEY, '1')
  } catch {
    // 静默忽略存储限制
  }
}

function startOnboardingTour() {
  brandMenuOpen.value = false
  activeLeftTool.value = null
  desktopSettingsOpen.value = false
  mobileRightOpen.value = false
  tourStep.value = 0
  tourActive.value = true
  nextTick(() => {
    requestAnimationFrame(() => {
      updateTourRect()
    })
  })
}

function openTourManually() {
  brandMenuOpen.value = false
  if (tourTimer) {
    clearTimeout(tourTimer)
    tourTimer = null
  }
  if (!started.value) {
    enterWorkspace()
    tourTimer = setTimeout(() => {
      tourTimer = null
      startOnboardingTour()
    }, 520)
    return
  }
  startOnboardingTour()
}

function nextTourStep() {
  if (tourStep.value < tourSteps.length - 1) {
    tourStep.value++
    nextTick(() => updateTourRect())
  } else {
    finishOnboardingTour()
  }
}

function prevTourStep() {
  if (tourStep.value > 0) {
    tourStep.value--
    nextTick(() => updateTourRect())
  }
}

function finishOnboardingTour() {
  tourActive.value = false
  tourRect.value = null
  markOnboardingDone()
}

function recordPdfExport() {
  pdfExportCount.value++
  try {
    localStorage.setItem(PDF_EXPORT_COUNT_STORAGE_KEY, String(pdfExportCount.value))
  } catch {
    // 静默忽略存储限制
  }
}

function toggleBrandMenu() {
  brandMenuOpen.value = !brandMenuOpen.value
}

function closeBrandMenu() {
  brandMenuOpen.value = false
}

function loadSavedPortals(): PortalItem[] {
  try {
    const raw = localStorage.getItem(PORTALS_STORAGE_KEY)
    if (!raw) return SHIZHENG_PORTALS.map((p) => ({ ...p }))
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return SHIZHENG_PORTALS.map((p) => ({ ...p }))
    return parsed
      .filter((item): item is PortalItem => {
        if (!item || typeof item !== 'object') return false
        const p = item as Record<string, unknown>
        return typeof p.id === 'string' && typeof p.name === 'string' && typeof p.url === 'string'
      })
      .map((p) => ({
        id: p.id,
        name: p.name,
        url: p.url,
        desc: typeof p.desc === 'string' ? p.desc : '',
        tag: typeof p.tag === 'string' ? p.tag : '自定义',
        badgeText: typeof p.badgeText === 'string' && p.badgeText ? p.badgeText : p.name.slice(0, 2),
        bg: typeof p.bg === 'string' && p.bg ? p.bg : PORTAL_COLORS[0],
        accent: typeof p.accent === 'string' && p.accent ? p.accent : '#ffffff',
        logoImage: typeof p.logoImage === 'string' ? p.logoImage : undefined,
      }))
  } catch {
    return SHIZHENG_PORTALS.map((p) => ({ ...p }))
  }
}

const portals = ref<PortalItem[]>(loadSavedPortals())
const revealedPortalId = ref<string | null>(null)
const draggingPortalId = ref<string | null>(null)
const editingLogoId = ref<string | null>(null)
const showAddPortal = ref(false)
const newPortalName = ref('')
const newPortalUrl = ref('')
const newPortalBadge = ref('')
const newPortalColor = ref<string>(PORTAL_COLORS[0])
const newPortalImage = ref<string | undefined>(undefined)

watch(
  portals,
  (list) => {
    try {
      localStorage.setItem(PORTALS_STORAGE_KEY, JSON.stringify(list))
    } catch {
      // 静默忽略存储异常
    }
  },
  { deep: true },
)

function normalizeUrl(input: string): string {
  const trimmed = input.trim()
  if (!trimmed) return ''
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
}

function readImageAsThumb(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const img = new Image()
      img.onload = () => {
        const size = 96
        const canvas = document.createElement('canvas')
        canvas.width = size
        canvas.height = size
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          resolve(String(reader.result || ''))
          return
        }
        const scale = Math.max(size / img.width, size / img.height)
        const w = img.width * scale
        const h = img.height * scale
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h)
        resolve(canvas.toDataURL('image/png'))
      }
      img.onerror = () => reject(new Error('图片读取失败'))
      img.src = String(reader.result || '')
    }
    reader.onerror = () => reject(new Error('文件读取失败'))
    reader.readAsDataURL(file)
  })
}

async function handlePortalLogoUpload(e: Event, targetId: string | 'new') {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const dataUrl = await readImageAsThumb(file)
    if (targetId === 'new') {
      newPortalImage.value = dataUrl
    } else {
      const item = portals.value.find((p) => p.id === targetId)
      if (item) item.logoImage = dataUrl
    }
  } catch {
    // 忽略无效图片
  }
}

function addCustomPortal() {
  const name = newPortalName.value.trim()
  const url = normalizeUrl(newPortalUrl.value)
  if (!name || !url) return
  let hostDesc = url
  try {
    hostDesc = new URL(url).hostname
  } catch {
    hostDesc = url
  }
  portals.value.push({
    id: `custom-${Date.now()}`,
    name,
    url,
    desc: hostDesc,
    tag: '自选',
    badgeText: (newPortalBadge.value.trim() || name.slice(0, 2)).slice(0, 2),
    bg: newPortalColor.value,
    accent: '#ffffff',
    logoImage: newPortalImage.value,
  })
  newPortalName.value = ''
  newPortalUrl.value = ''
  newPortalBadge.value = ''
  newPortalColor.value = PORTAL_COLORS[0]
  newPortalImage.value = undefined
  showAddPortal.value = false
}

function removePortal(id: string) {
  portals.value = portals.value.filter((p) => p.id !== id)
  if (revealedPortalId.value === id) revealedPortalId.value = null
  if (editingLogoId.value === id) editingLogoId.value = null
}

function restoreDefaultPortals() {
  portals.value = SHIZHENG_PORTALS.map((p) => ({ ...p }))
}

function handlePortalDragStart(e: DragEvent, id: string) {
  draggingPortalId.value = id
  revealedPortalId.value = null
  editingLogoId.value = null
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', id)
  }
}

function handlePortalDragEnter(targetId: string) {
  const fromId = draggingPortalId.value
  if (!fromId || fromId === targetId) return
  const fromIdx = portals.value.findIndex((p) => p.id === fromId)
  const toIdx = portals.value.findIndex((p) => p.id === targetId)
  if (fromIdx === -1 || toIdx === -1) return
  const next = [...portals.value]
  const [moved] = next.splice(fromIdx, 1)
  next.splice(toIdx, 0, moved)
  portals.value = next
}

function handlePortalDragEnd() {
  draggingPortalId.value = null
}

const activeGridTheme = computed(() => GRID_THEMES[gridTheme.value])

const dailyMaterials = ref<ShenlunMaterial[]>([])
const libraryMaterials = ref<ShenlunMaterial[]>([])
const latestDailyDate = computed(() => dailyMaterials.value[0]?.date ?? '')

async function loadDailyMaterials() {
  try {
    const todayKey = formatTodayDate()
    const res = await fetch(`/daily-materials.json?d=${todayKey}`, { cache: 'no-cache' })
    if (!res.ok) return
    const data = await res.json()
    if (!data || !Array.isArray(data.items)) return
    const valid: ShenlunMaterial[] = data.items
      .filter(
        (item: unknown): item is ShenlunMaterial =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as ShenlunMaterial).id === 'string' &&
          typeof (item as ShenlunMaterial).title === 'string' &&
          typeof (item as ShenlunMaterial).content === 'string',
      )
      .map((item: ShenlunMaterial) => ({
        ...item,
        isDaily: true,
        tag: item.tag || '每日拾萃',
      }))
    dailyMaterials.value = valid
  } catch {
    // 静默回退至内置素材库
  }
}

async function loadLibraryMaterials() {
  try {
    const res = await fetch('/materials-library.json')
    if (!res.ok) return
    const data = await res.json()
    if (!data || !Array.isArray(data.items)) return
    const valid: ShenlunMaterial[] = data.items.filter(
      (item: unknown): item is ShenlunMaterial =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as ShenlunMaterial).id === 'string' &&
        typeof (item as ShenlunMaterial).title === 'string' &&
        typeof (item as ShenlunMaterial).content === 'string',
    )
    libraryMaterials.value = valid
  } catch {
    // 静默回退至内置素材库
  }
}

function formatShortMaterialDate(dateStr?: string): string {
  if (!dateStr) return ''
  const parts = dateStr.split('-')
  if (parts.length !== 3) return dateStr
  return `${parts[1]}.${parts[2]}`
}

const allMaterials = computed<ShenlunMaterial[]>(() => {
  const merged = [...dailyMaterials.value, ...SHENLUN_MATERIALS, ...libraryMaterials.value]
  const seen = new Set<string>()
  return merged.filter((m) => {
    const key = m.title.trim()
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
})

const libraryCategories = computed(() => [
  '全部',
  ...(dailyMaterials.value.length > 0 ? ['每日'] : []),
  '收藏',
  ...MATERIAL_CATEGORIES.filter((c) => c !== '全部'),
])

const filteredMaterials = computed(() => {
  const kw = materialSearch.value.trim().toLowerCase()
  return allMaterials.value.filter((m) => {
    if (selectedCategory.value === '每日') {
      if (!m.isDaily) return false
    } else if (selectedCategory.value === '收藏') {
      if (!favoriteMaterialIds.value.includes(m.id)) return false
    } else if (selectedCategory.value !== '全部' && m.category !== selectedCategory.value) {
      return false
    }
    if (!kw) return true
    return (
      m.title.toLowerCase().includes(kw) ||
      m.content.toLowerCase().includes(kw) ||
      m.category.toLowerCase().includes(kw) ||
      m.tag.toLowerCase().includes(kw) ||
      (m.keywords?.some((k) => k.toLowerCase().includes(kw)) ?? false)
    )
  })
})

function toggleFavoriteMaterial(id: string) {
  if (favoriteMaterialIds.value.includes(id)) {
    favoriteMaterialIds.value = favoriteMaterialIds.value.filter((x) => x !== id)
  } else {
    favoriteMaterialIds.value = [id, ...favoriteMaterialIds.value]
  }
  try {
    localStorage.setItem(FAV_MATERIALS_STORAGE_KEY, JSON.stringify(favoriteMaterialIds.value))
  } catch {
    // 忽略存储限制
  }
}

function markMaterialPracticed(id: string) {
  if (practicedMaterialIds.value.includes(id)) return
  practicedMaterialIds.value = [id, ...practicedMaterialIds.value]
  try {
    localStorage.setItem(
      PRACTICED_MATERIALS_STORAGE_KEY,
      JSON.stringify(practicedMaterialIds.value),
    )
  } catch {
    // 忽略存储限制
  }
}

function toggleExpandMaterial(id: string) {
  expandedMaterialId.value = expandedMaterialId.value === id ? null : id
}

function pickRandomMaterial() {
  const pool = filteredMaterials.value.length > 0 ? filteredMaterials.value : allMaterials.value
  if (pool.length === 0) return
  // 若当前筛选结果为空则自动重置到「全部」
  if (filteredMaterials.value.length === 0) {
    selectedCategory.value = '全部'
    materialSearch.value = ''
  }
  const unpracticed = pool.filter(
    (m) => !practicedMaterialIds.value.includes(m.id) && m.id !== expandedMaterialId.value,
  )
  const candidates =
    unpracticed.length > 0
      ? unpracticed
      : pool.filter((m) => m.id !== expandedMaterialId.value)
  const list = candidates.length > 0 ? candidates : pool
  const picked = list[Math.floor(Math.random() * list.length)]
  expandedMaterialId.value = picked.id
  nextTick(() => {
    const el = document.querySelector(`[data-material-id="${picked.id}"]`)
    el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  })
}

function persistHints() {
  try {
    localStorage.setItem(
      HINTS_STORAGE_KEY,
      JSON.stringify({
        visitedPaper: hasVisitedPaper.value,
        usedEdge: hasUsedEdge.value,
      }),
    )
  } catch {
    // 静默忽略隐私模式存储限制
  }
}

let saveDraftTimer: ReturnType<typeof setTimeout> | null = null
watch(
  [articles, currentIndex, currentFont, ink, gridTheme],
  () => {
    if (saveDraftTimer) clearTimeout(saveDraftTimer)
    saveDraftTimer = setTimeout(() => {
      try {
        localStorage.setItem(
          DRAFT_STORAGE_KEY,
          JSON.stringify({
            articles: articles.value,
            currentIndex: currentIndex.value,
            currentFont: currentFont.value,
            ink: ink.value,
            gridTheme: gridTheme.value,
          }),
        )
      } catch {
        // 静默忽略配额或权限异常
      }
      saveDraftTimer = null
    }, 280)
  },
  { deep: true },
)
const shapes = ref<Map<string, string>>(new Map())
const missingChars = ref<string[]>([])
const fontError = ref('')
const titleHint = ref('')
let titleHintTimer: ReturnType<typeof setTimeout> | null = null
const centeredTitleSet = new Set<string>()
const exporting = ref(false)
const exportingPng = ref(false)
const exportError = ref('')
const readyShareFile = ref<{
  files: File[]
  title: string
  label: string
  sizeText: string
  hint: string
} | null>(null)
const isMobileDevice =
  typeof navigator !== 'undefined' && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)
const isWeChatBrowser =
  typeof navigator !== 'undefined' && /\bMicroMessenger\b/i.test(navigator.userAgent)
const textareaRef = ref<HTMLTextAreaElement | null>(null)
const stageRef = ref<HTMLElement | null>(null)
const stackRef = ref<HTMLElement | null>(null)

const leftQuoteCols = [
  [
    '为天地立心，为生民立命，为往圣继绝学，为万世开太平',
    '江山就是人民，人民就是江山',
    '治国有常，利民为本',
    '先天下之忧而忧，后天下之乐而乐',
    '政之所兴在顺民心，政之所废在逆民心',
  ],
  [
    '民之所忧，我必念之；民之所盼，我必行之',
    '功成不必在我，功成必定有我',
    '些小吾曹州县吏，一枝一叶总关情',
    '利民之事，丝发必兴；厉民之事，毫末必去',
    '我将无我，不负人民',
  ],
  [
    '大道至简，实干为要',
    '空谈误国，实干兴邦',
    '以百姓心为心，与人民同呼吸、共命运',
    '民惟邦本，本固邦宁',
    '一枝一叶总关情，一点一滴见初心',
  ],
  [
    '知屋漏者在宇下，知政失者在草野',
    '涉浅水者得鱼虾，涉深水者得蛟龙',
    '民生无小事，枝叶总关情',
    '守正创新，行稳致远',
    '不忘初心，牢记使命',
  ],
]

const rightQuoteCols = [
  [
    '把申论写在祖国的大地上',
    '路虽远，行则将至；事虽难，做则必成',
    '青年一代有理想、有本领、有担当，国家就有前途，民族就有希望',
    '追风赶月莫停留，平芜尽处是春山',
    '艰难方显勇毅，磨砺始得玉成',
  ],
  [
    '时代各有不同，青春一脉相承',
    '纸上得来终觉浅，绝知此事要躬行',
    '星光不问赶路人，时光不负有心人',
    '踔厉奋发，勇毅前行',
    '心有所信，方能行远',
  ],
  [
    '道阻且长，行则将至；行而不辍，未来可期',
    '致广大而尽精微',
    '于危机中育新机，于变局中开新局',
    '逢山开道，遇水架桥',
    '行百里者半九十',
  ],
  [
    '志之所趋，无远弗届，穷山距海，不能限也',
    '以史为鉴，开创未来',
    '踔厉奋发新时代，笃行不怠向未来',
    '唯有脚沾泥土，方能心怀山河',
    '把论文写在祖国大地上，把奋斗融入时代洪流中',
  ],
]

const leftColTiming = [
  { dur: '86s', delay: '-18s' },
  { dur: '68s', delay: '-42s' },
  { dur: '76s', delay: '-9s' },
  { dur: '62s', delay: '-31s' },
]

const rightColTiming = [
  { dur: '64s', delay: '-14s' },
  { dur: '78s', delay: '-36s' },
  { dur: '68s', delay: '-6s' },
  { dur: '88s', delay: '-48s' },
]

// 滚轮围绕鼠标缩放 & 放大拖拽状态
const zoom = ref(1)
const panX = ref(0)
const panY = ref(0)
const isDragging = ref(false)
const isResettingZoom = ref(false)
let dragActive = false
let didDrag = false
let dragStartX = 0
let dragStartY = 0
let dragOriginX = 0
let dragOriginY = 0
let resetZoomTimer: ReturnType<typeof setTimeout> | null = null
let lastWheelTurnAt = 0
let wheelAccum = 0
let wheelResetTimer: ReturnType<typeof setTimeout> | null = null
const fastDraw = ref(false)

// 抽纸覆盖 & 删页退场动效状态
const drawDir = ref<DrawDir>('none')
const drawAnimKey = ref(0)
const underDoc = ref<ShenlunLayoutResult | null>(null)
const underPageNum = ref(1)
const deletingDoc = ref<ShenlunLayoutResult | null>(null)
const deletingPageNum = ref(1)
const deleteAnimKey = ref(0)
let drawTimer: ReturnType<typeof setTimeout> | null = null
let deleteTimer: ReturnType<typeof setTimeout> | null = null

interface DeletedPageSnapshot {
  articles: ArticleItem[]
  currentIndex: number
  pageNum: number
}
const undoPageSnapshot = ref<DeletedPageSnapshot | null>(null)
let undoToastTimer: ReturnType<typeof setTimeout> | null = null

function buildCenteredTitleLine(rawTitle?: string): string {
  const clean = sanitizeShenlunText(String(rawTitle || ''))
    .replace(/^[\s　]+/, '')
    .trimEnd()
  if (!clean) return ''
  const measured = layoutShenlun(clean)
  if (measured.overflowCount === 0 && measured.usedCells > 0 && measured.usedCells < SHENLUN.cols) {
    const padCount = Math.floor((SHENLUN.cols - measured.usedCells) / 2)
    return `${'　'.repeat(padCount)}${clean}`
  }
  return clean
}

function composeArticleRenderText(article: ArticleItem): string {
  const titleLine = buildCenteredTitleLine(article.title)
  if (!titleLine) return article.text
  if (!article.text) return titleLine
  return `${titleLine}\n${article.text}`
}

function getArticleTitlePrefixLen(article: ArticleItem): number {
  const titleLine = buildCenteredTitleLine(article.title)
  return titleLine ? titleLine.length + 1 : 0
}

// 按「篇」自动连排：粘贴多少字就自动生成多少页，标尺自然累加（标题栏内容自动居中排在首行）
const articleLayouts = computed(() =>
  articles.value.map((a) => layoutShenlunArticle(composeArticleRenderText(a), a.extraBlankPages)),
)

const flatSheets = computed<SheetView[]>(() => {
  const list: SheetView[] = []
  articleLayouts.value.forEach((layout, articleIndex) => {
    const article = articles.value[articleIndex]
    const contentPages = layout.pages.length - article.extraBlankPages
    const headerLabel = formatKeywordsHeader(article.keywords)
    const creditLabel = (article.credit || '').trim()
    layout.pages.forEach((pageDoc, pageInArticle) => {
      list.push({
        articleIndex,
        articleId: article.id,
        pageInArticle,
        articlePageCount: layout.pages.length,
        isExtraBlank: pageInArticle >= contentPages,
        articleTotalUsedCells: layout.totalUsedCells,
        headerKeywordsLabel: pageInArticle === 0 ? headerLabel : '',
        creditLabel,
        doc: pageDoc,
      })
    })
  })
  return list
})

const totalPages = computed(() => flatSheets.value.length)

watch(totalPages, (len) => {
  if (currentIndex.value >= len) {
    currentIndex.value = Math.max(0, len - 1)
  }
})

const pageDocs = computed(() => flatSheets.value.map((s) => s.doc))
const currentSheet = computed(() => flatSheets.value[currentIndex.value] ?? flatSheets.value[0])
const doc = computed(() => currentSheet.value.doc)
const isLastPage = computed(() => currentIndex.value === totalPages.value - 1)
const hasPrevPage = computed(() => currentIndex.value > 0)
const canDeleteCurrent = computed(() => totalPages.value > 1)
const canContinueEssay = computed(() => currentSheet.value.articlePageCount < 30)

const currentPageLabel = computed(() => {
  const sheet = currentSheet.value
  const start = sheet.doc.startOffset
  const end = start + SHENLUN.capacity
  if (sheet.articlePageCount === 1) {
    return '小题 · 600字'
  }
  if (sheet.articlePageCount === 2) {
    return `大作文 · ${start + 1}–${end}`
  }
  return `长文 · 第 ${sheet.pageInArticle + 1} 页`
})

const currentTitle = computed({
  get: () => articles.value[currentSheet.value.articleIndex]?.title ?? '',
  set: (val: string) => {
    const idx = currentSheet.value.articleIndex
    if (articles.value[idx]) {
      articles.value[idx].title = val
    }
  },
})

const currentText = computed({
  get: () => articles.value[currentSheet.value.articleIndex]?.text ?? '',
  set: (val: string) => {
    const idx = currentSheet.value.articleIndex
    if (articles.value[idx]) {
      articles.value[idx].text = val
    }
  },
})

const currentKeywords = computed({
  get: () => articles.value[currentSheet.value.articleIndex]?.keywords ?? '',
  set: (val: string) => {
    const idx = currentSheet.value.articleIndex
    if (articles.value[idx]) {
      articles.value[idx].keywords = val
    }
  },
})

const leftTools: { id: LeftTool; label: string }[] = [
  { id: 'font', label: '字体' },
  { id: 'ink', label: '描红' },
  { id: 'export', label: '导出' },
]

const activeToolIndex = computed(() =>
  activeLeftTool.value ? leftTools.findIndex((t) => t.id === activeLeftTool.value) : -1,
)
const lastToolIndex = ref(0)

watch(
  activeToolIndex,
  (idx) => {
    if (idx >= 0) lastToolIndex.value = idx
  },
  { flush: 'sync' },
)

const mobileDockActiveIndex = computed(() => {
  if (mobileRightOpen.value) return 0
  if (activeLeftTool.value) {
    const idx = leftTools.findIndex((t) => t.id === activeLeftTool.value)
    return idx >= 0 ? idx + 1 : -1
  }
  return -1
})
const mobileDockLastIndex = ref(0)

watch(
  mobileDockActiveIndex,
  (idx) => {
    if (idx >= 0) mobileDockLastIndex.value = idx
  },
  { flush: 'sync' },
)

// 移动端文稿抽屉可拖动高度（占视口百分比）与光标联动聚焦偏移
const mobileSheetHeightPct = ref(48)
const isResizingMobileSheet = ref(false)
const mobileFocusShiftY = ref(0)
let sheetDragStartY = 0
let sheetDragStartPct = 48

function handleSheetDragStart(e: TouchEvent) {
  if (e.touches.length !== 1) return
  isResizingMobileSheet.value = true
  sheetDragStartY = e.touches[0].clientY
  sheetDragStartPct = mobileSheetHeightPct.value
}

function handleSheetDragMove(e: TouchEvent) {
  if (!isResizingMobileSheet.value || e.touches.length !== 1) return
  const dy = sheetDragStartY - e.touches[0].clientY
  const deltaPct = (dy / Math.max(320, window.innerHeight)) * 100
  mobileSheetHeightPct.value = Math.min(78, Math.max(26, sheetDragStartPct + deltaPct))
  syncMobilePaperFocus()
}

function handleSheetDragEnd() {
  isResizingMobileSheet.value = false
}

function syncMobilePaperFocus() {
  if (
    typeof window === 'undefined' ||
    window.innerWidth > 768 ||
    !mobileRightOpen.value ||
    activeRightTab.value !== 'content'
  ) {
    mobileFocusShiftY.value = 0
    return
  }

  const el = textareaRef.value
  const artIdx = currentSheet.value.articleIndex
  const titlePrefixLen = articles.value[artIdx] ? getArticleTitlePrefixLen(articles.value[artIdx]) : 0
  const cursor = (el ? (el.selectionStart ?? 0) : 0) + titlePrefixLen
  const artLayout = articleLayouts.value[artIdx]
  if (!artLayout || artLayout.pages.length === 0) {
    mobileFocusShiftY.value = 0
    return
  }

  // 根据光标位置自动切到对应页，并计算该光标在纸面纵向的相对位置 (0..1)
  let pageInArt = currentSheet.value.pageInArticle
  let rowFrac = 0.25
  let matchedPage = artLayout.pages[pageInArt]

  for (let i = 0; i < artLayout.pages.length; i++) {
    const p = artLayout.pages[i]
    const s = p.srcStart ?? 0
    const e = p.srcEnd ?? 0
    if (cursor >= s && (cursor <= e || i === artLayout.pages.length - 1)) {
      pageInArt = i
      matchedPage = p
      break
    }
  }

  // 如果光标落在了同篇文章的另一页，自动翻到那一页
  if (pageInArt !== currentSheet.value.pageInArticle) {
    let baseIdx = 0
    for (let i = 0; i < artIdx; i++) {
      baseIdx += articleLayouts.value[i].pages.length
    }
    currentIndex.value = baseIdx + pageInArt
  }

  if (matchedPage && matchedPage.slots.length > 0) {
    const pStart = matchedPage.srcStart ?? 0
    const pEnd = Math.max(pStart + 1, matchedPage.srcEnd ?? pStart + 1)
    const ratio = Math.min(1, Math.max(0, (cursor - pStart) / (pEnd - pStart)))
    const slotIdx = Math.min(
      matchedPage.slots.length - 1,
      Math.floor(ratio * matchedPage.slots.length),
    )
    const row = matchedPage.slots[slotIdx]?.row ?? 0
    rowFrac = (row + 0.5) / SHENLUN.rows
  }

  // 计算上半屏可视区域中心，并将光标所在纸面行居中对齐到上半屏
  const vh = window.innerHeight
  const drawerPx = (vh * mobileSheetHeightPct.value) / 100 + 70
  const topSafe = 48
  const visibleBottom = Math.max(topSafe + 120, vh - drawerPx)
  const visibleCenterY = (topSafe + visibleBottom) / 2
  const stageCenterY = vh / 2
  const stackH = stackRef.value?.offsetHeight || Math.min(vh * 0.62, ((window.innerWidth - 88) * 297) / 210)
  // 纸面正文区约占整张 A4 高度的 10%..92%
  const paperCursorOffsetFromCenter = (0.1 + rowFrac * 0.82 - 0.5) * stackH
  const rawShift = visibleCenterY - stageCenterY - paperCursorOffsetFromCenter
  const maxShift = stackH * 0.58
  mobileFocusShiftY.value = Math.max(-maxShift, Math.min(maxShift, Math.round(rawShift)))
}

watch([mobileRightOpen, activeRightTab], ([open, tab]) => {
  if (!open || tab !== 'content') {
    mobileFocusShiftY.value = 0
  } else {
    nextTick(() => syncMobilePaperFocus())
  }
})

const currentFontName = computed(
  () => allFonts.value.find((f) => f.id === currentFont.value)?.name ?? '猫啃硬笔楷书',
)

const charFillColor = computed(() => {
  const v = Math.round(255 * (1 - ink.value / 100))
  return `rgb(${v}, ${v}, ${v})`
})

const paperTransformStyle = computed(() => ({
  '--zoom': zoom.value.toFixed(4),
  transform: `translate3d(${panX.value.toFixed(2)}px, ${(panY.value + mobileFocusShiftY.value).toFixed(2)}px, 0)`,
}))

const activeFontName = computed(() => {
  const found =
    customFonts.value.find((f) => f.id === currentFont.value) ??
    FONTS.find((f) => f.id === currentFont.value)
  return found?.name ?? '字体'
})

const fontLoadingLabel = computed(() => {
  if (fontLoadStage.value === 'parsing') {
    return `正在解析「${activeFontName.value}」字形…`
  }
  if (fontProgress.value > 0 && fontProgress.value < 100) {
    return `正在加载「${activeFontName.value}」 ${fontProgress.value}%`
  }
  return `正在加载「${activeFontName.value}」…`
})

function toggleMobileRightSheet() {
  if (mobileRightOpen.value) {
    mobileRightOpen.value = false
  } else {
    activeLeftTool.value = null
    mobileRightOpen.value = true
  }
}

function toggleMobileLeftTool(tool: LeftTool) {
  if (activeLeftTool.value === tool) {
    activeLeftTool.value = null
  } else {
    mobileRightOpen.value = false
    activeLeftTool.value = tool
  }
}

function closeAllMobileSheets() {
  activeLeftTool.value = null
  mobileRightOpen.value = false
}

let outlineSeq = 0

async function refreshOutlines() {
  const seq = ++outlineSeq
  const alreadyLoaded = isFontLoaded(currentFont.value)
  if (!alreadyLoaded) {
    fontLoading.value = true
    fontProgress.value = 0
    fontLoadStage.value = 'downloading'
  }
  try {
    const res = await extractCharOutlines(pageDocs.value, currentFont.value, (pct, stage) => {
      if (seq === outlineSeq) {
        fontProgress.value = pct
        fontLoadStage.value = stage
      }
    })
    if (seq !== outlineSeq) return
    shapes.value = res.shapes
    missingChars.value = res.missing
    fontError.value = ''
    if (res.shapes.size > 0) {
      trackCopybookGenerated(pageDocs.value.length, res.shapes.size)
    }
  } catch (err) {
    if (seq !== outlineSeq) return
    fontError.value = err instanceof Error ? err.message : '字体加载失败'
  } finally {
    if (seq === outlineSeq) {
      fontLoading.value = false
      fontProgress.value = 100
      fontLoadStage.value = 'done'
    }
  }
}

watch(
  [pageDocs, currentFont],
  () => {
    void refreshOutlines()
  },
  { immediate: true },
)

function triggerSheetDraw(
  dir: 'right' | 'left',
  prevSnapshot: ShenlunLayoutResult,
  prevPageNum: number,
  rapid = false,
) {
  if (drawTimer) clearTimeout(drawTimer)
  fastDraw.value = rapid
  underDoc.value = prevSnapshot
  underPageNum.value = prevPageNum
  drawDir.value = dir
  drawAnimKey.value++
  drawTimer = setTimeout(() => {
    drawDir.value = 'none'
    underDoc.value = null
    fastDraw.value = false
    drawTimer = null
  }, rapid ? 340 : 660)
}

function addPage(mode: PageMode) {
  if (!hasUsedEdge.value) {
    hasUsedEdge.value = true
    persistHints()
  }
  const prevSnapshot = doc.value
  const prevNum = currentIndex.value + 1
  if (mode === 'essay') {
    if (!canContinueEssay.value) return
    const artIdx = currentSheet.value.articleIndex
    articles.value[artIdx].extraBlankPages++
    nextTick(() => {
      // 跳到当前篇刚追加的最后一页空白续页
      let targetIdx = 0
      for (let i = 0; i <= artIdx; i++) {
        targetIdx += articleLayouts.value[i].pages.length
      }
      currentIndex.value = Math.max(0, targetIdx - 1)
      triggerSheetDraw('right', prevSnapshot, prevNum)
    })
    return
  }

  articles.value.push({
    id: nextArticleId++,
    text: '',
    extraBlankPages: 0,
  })
  nextTick(() => {
    currentIndex.value = totalPages.value - 1
    triggerSheetDraw('right', prevSnapshot, prevNum)
  })
}

function goPrevPage(rapid = false) {
  if (!hasPrevPage.value) return
  const prevSnapshot = doc.value
  const prevNum = currentIndex.value + 1
  currentIndex.value--
  triggerSheetDraw('left', prevSnapshot, prevNum, rapid)
}

function goNextPage(rapid = false) {
  if (isLastPage.value) return
  const prevSnapshot = doc.value
  const prevNum = currentIndex.value + 1
  currentIndex.value++
  triggerSheetDraw('right', prevSnapshot, prevNum, rapid)
}

function removeCurrentPage() {
  if (!canDeleteCurrent.value) return
  if (deleteTimer) clearTimeout(deleteTimer)
  if (undoToastTimer) clearTimeout(undoToastTimer)

  // 保存撤回快照
  undoPageSnapshot.value = {
    articles: articles.value.map((a) => ({ ...a })),
    currentIndex: currentIndex.value,
    pageNum: currentIndex.value + 1,
  }
  undoToastTimer = setTimeout(() => {
    undoPageSnapshot.value = null
    undoToastTimer = null
  }, 6000)

  deletingDoc.value = doc.value
  deletingPageNum.value = currentIndex.value + 1
  deleteAnimKey.value++

  const sheet = currentSheet.value
  const article = articles.value[sheet.articleIndex]
  if (sheet.isExtraBlank) {
    article.extraBlankPages = Math.max(0, article.extraBlankPages - 1)
  } else if (sheet.articlePageCount === 1 && articles.value.length > 1) {
    articles.value.splice(sheet.articleIndex, 1)
  } else if (sheet.doc.srcStart !== undefined && sheet.doc.srcEnd !== undefined) {
    const prefixLen = getArticleTitlePrefixLen(article)
    const raw = article.text
    if (sheet.pageInArticle === 0 && prefixLen > 0) {
      article.title = ''
    }
    const bodyStart = Math.max(0, sheet.doc.srcStart - prefixLen)
    const bodyEnd = Math.max(0, sheet.doc.srcEnd - prefixLen)
    const nextRaw = (raw.slice(0, bodyStart) + raw.slice(bodyEnd))
      .replace(/\n{2,}/g, '\n')
      .replace(/^\n+|\n+$/g, '')
    article.text = nextRaw
    if (!nextRaw.trim() && !article.title?.trim()) {
      if (article.extraBlankPages > 0) {
        article.extraBlankPages = Math.max(0, article.extraBlankPages - 1)
      } else if (articles.value.length > 1) {
        articles.value.splice(sheet.articleIndex, 1)
      }
    }
  } else if (article.extraBlankPages > 0) {
    article.extraBlankPages = Math.max(0, article.extraBlankPages - 1)
  } else if (articles.value.length > 1) {
    articles.value.splice(sheet.articleIndex, 1)
  }

  nextTick(() => {
    if (currentIndex.value >= totalPages.value) {
      currentIndex.value = Math.max(0, totalPages.value - 1)
    }
  })

  deleteTimer = setTimeout(() => {
    deletingDoc.value = null
    deleteTimer = null
  }, 480)
}

function undoRemovePage() {
  const snap = undoPageSnapshot.value
  if (!snap) return
  if (undoToastTimer) {
    clearTimeout(undoToastTimer)
    undoToastTimer = null
  }
  articles.value = snap.articles.map((a) => ({ ...a }))
  currentIndex.value = snap.currentIndex
  undoPageSnapshot.value = null
}

function dismissUndoToast() {
  if (undoToastTimer) {
    clearTimeout(undoToastTimer)
    undoToastTimer = null
  }
  undoPageSnapshot.value = null
}

function handlePaperWheel(e: WheelEvent) {
  if (!introDismissed.value) return
  if (drawDir.value !== 'none' || Date.now() - lastWheelTurnAt < 700) return
  const stage = stageRef.value
  const stack = stackRef.value
  if (!stage || !stack) return
  const rect = stage.getBoundingClientRect()
  const cx = rect.left + rect.width / 2
  const cy = rect.top + rect.height / 2
  const mx = e.clientX - cx
  const my = e.clientY - cy

  const factor = Math.exp(-e.deltaY * 0.0014)
  const nextScale = Math.min(3.2, Math.max(0.55, zoom.value * factor))
  if (Math.abs(nextScale - zoom.value) < 0.0001) return

  const ratio = nextScale / zoom.value
  let nextX = mx - (mx - panX.value) * ratio
  let nextY = my - (my - panY.value) * ratio

  if (nextScale <= 1) {
    nextX = 0
    nextY = 0
  } else {
    const baseW = stack.offsetWidth / zoom.value
    const baseH = stack.offsetHeight / zoom.value
    const maxPanX = (baseW * (nextScale - 1)) / 2
    const maxPanY = (baseH * (nextScale - 1)) / 2
    nextX = Math.min(maxPanX, Math.max(-maxPanX, nextX))
    nextY = Math.min(maxPanY, Math.max(-maxPanY, nextY))
  }

  zoom.value = nextScale
  panX.value = nextX
  panY.value = nextY
}

function handleStageWheel(e: WheelEvent) {
  if (Math.abs(e.deltaY) < 2) return
  if (wheelResetTimer) clearTimeout(wheelResetTimer)
  wheelResetTimer = setTimeout(() => {
    wheelAccum = 0
  }, 180)

  // 反向滚动时立刻清零累计值，避免滞后
  if ((wheelAccum > 0 && e.deltaY < 0) || (wheelAccum < 0 && e.deltaY > 0)) {
    wheelAccum = 0
  }
  wheelAccum += e.deltaY

  const threshold = 90
  const now = Date.now()
  if (now - lastWheelTurnAt < 110) return

  if (wheelAccum >= threshold) {
    wheelAccum -= threshold
    if (!isLastPage.value) {
      const rapid = now - lastWheelTurnAt < 420
      lastWheelTurnAt = now
      goNextPage(rapid)
    } else {
      wheelAccum = 0
    }
  } else if (wheelAccum <= -threshold) {
    wheelAccum += threshold
    if (hasPrevPage.value) {
      const rapid = now - lastWheelTurnAt < 420
      lastWheelTurnAt = now
      goPrevPage(rapid)
    } else {
      wheelAccum = 0
    }
  }
}

function resetZoom(animated = true) {
  if (Math.abs(zoom.value - 1) < 0.001 && panX.value === 0 && panY.value === 0) return
  if (resetZoomTimer) clearTimeout(resetZoomTimer)
  if (animated) {
    isResettingZoom.value = true
    resetZoomTimer = setTimeout(() => {
      isResettingZoom.value = false
      resetZoomTimer = null
    }, 360)
  }
  zoom.value = 1
  panX.value = 0
  panY.value = 0
}

function handlePaperMouseDown(e: MouseEvent) {
  if (e.button !== 0 || zoom.value <= 1.001) return
  dragActive = true
  didDrag = false
  dragStartX = e.clientX
  dragStartY = e.clientY
  dragOriginX = panX.value
  dragOriginY = panY.value
  window.addEventListener('mousemove', handleWindowMouseMove)
  window.addEventListener('mouseup', handleWindowMouseUp)
}

function handleWindowMouseMove(e: MouseEvent) {
  if (!dragActive) return
  const dx = e.clientX - dragStartX
  const dy = e.clientY - dragStartY
  if (!didDrag && Math.hypot(dx, dy) > 4) {
    didDrag = true
    isDragging.value = true
  }
  if (!didDrag) return

  const stack = stackRef.value
  if (!stack) return
  const baseW = stack.offsetWidth / zoom.value
  const baseH = stack.offsetHeight / zoom.value
  const maxPanX = (baseW * (zoom.value - 1)) / 2
  const maxPanY = (baseH * (zoom.value - 1)) / 2
  panX.value = Math.min(maxPanX, Math.max(-maxPanX, dragOriginX + dx))
  panY.value = Math.min(maxPanY, Math.max(-maxPanY, dragOriginY + dy))
}

function handleWindowMouseUp() {
  dragActive = false
  isDragging.value = false
  window.removeEventListener('mousemove', handleWindowMouseMove)
  window.removeEventListener('mouseup', handleWindowMouseUp)
}

// 触屏手势：双指捏合缩放、放大后单指拖动、双击放大/还原、100% 时左右滑翻页、上下滑切换开屏/工作区
let touchMode: 'none' | 'pan' | 'swipe' | 'pinch' = 'none'
let touchStartX = 0
let touchStartY = 0
let touchOriginX = 0
let touchOriginY = 0
let pinchStartDist = 0
let pinchStartZoom = 1
let lastPaperTapTime = 0
let lastPaperTapX = 0
let lastPaperTapY = 0
let suppressNextPaperClick = false

function animatePaperZoom(targetZoom: number, targetPanX = 0, targetPanY = 0) {
  isResettingZoom.value = true
  zoom.value = targetZoom
  panX.value = targetPanX
  panY.value = targetPanY
  if (resetZoomTimer) clearTimeout(resetZoomTimer)
  resetZoomTimer = setTimeout(() => {
    isResettingZoom.value = false
    resetZoomTimer = null
  }, 280)
}

function returnToIntro() {
  if (focusTimer) {
    clearTimeout(focusTimer)
    focusTimer = null
  }
  started.value = false
  introDismissed.value = false
  activeLeftTool.value = null
  desktopSettingsOpen.value = false
  mobileRightOpen.value = false
  mobileFocusShiftY.value = 0
  if (zoom.value !== 1 || panX.value !== 0 || panY.value !== 0) {
    resetZoom(true)
  }
}

function enterWorkspace() {
  if (!introDismissed.value) introDismissed.value = true
  if (!hasVisitedPaper.value) {
    hasVisitedPaper.value = true
    persistHints()
  }
  if (zoom.value !== 1 || panX.value !== 0 || panY.value !== 0) {
    resetZoom(true)
  }
  const shouldRunFirstTour = !onboardingDone.value
  if (shouldRunFirstTour && !hasAnyTextToSave.value) {
    articles.value[0].text = ONBOARDING_SAMPLE_TEXT
  }
  started.value = true
  activeLeftTool.value = null
  desktopSettingsOpen.value = false
  trackStartEdit('paper')
  if (shouldRunFirstTour) {
    if (tourTimer) clearTimeout(tourTimer)
    tourTimer = setTimeout(() => {
      tourTimer = null
      if (started.value && !tourActive.value) {
        startOnboardingTour()
      }
    }, 520)
  } else if (activeRightTab.value === 'content' && window.innerWidth > 768) {
    focusTimer = setTimeout(() => {
      textareaRef.value?.focus({ preventScroll: true })
      focusTimer = null
    }, 260)
  }
}

function handleStageClick(e: MouseEvent) {
  // 电脑端点击纸张上部的空白区域，丝滑回到开屏介绍界面
  if (window.innerWidth <= 768 || !started.value) return
  if (e.target !== stageRef.value) return
  const stackRect = stackRef.value?.getBoundingClientRect()
  if (!stackRect) return
  // 纸张上方空白区（以及紧贴顶部上方区域）点击即可复现开屏
  if (e.clientY < stackRect.top + 8) {
    returnToIntro()
  }
}

function handlePaperTouchStart(e: TouchEvent) {
  if (e.touches.length === 2) {
    touchMode = 'pinch'
    const [a, b] = [e.touches[0], e.touches[1]]
    pinchStartDist = Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY)
    pinchStartZoom = zoom.value
    return
  }
  if (e.touches.length === 1) {
    const t = e.touches[0]
    touchStartX = t.clientX
    touchStartY = t.clientY
    touchOriginX = panX.value
    touchOriginY = panY.value
    touchMode = zoom.value > 1.01 ? 'pan' : 'swipe'
  }
}

function handlePaperTouchMove(e: TouchEvent) {
  if (touchMode === 'pinch' && e.touches.length === 2 && pinchStartDist > 0) {
    e.preventDefault()
    const [a, b] = [e.touches[0], e.touches[1]]
    const dist = Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY)
    const minScale = window.innerWidth <= 768 ? 0.85 : 0.55
    const nextScale = Math.min(3.2, Math.max(minScale, pinchStartZoom * (dist / pinchStartDist)))
    zoom.value = nextScale
    if (nextScale <= 1) {
      panX.value = 0
      panY.value = 0
    }
    return
  }
  if (touchMode === 'pan' && e.touches.length === 1) {
    e.preventDefault()
    const t = e.touches[0]
    const stack = stackRef.value
    if (!stack) return
    const baseW = stack.offsetWidth / zoom.value
    const baseH = stack.offsetHeight / zoom.value
    const maxPanX = (baseW * (zoom.value - 1)) / 2
    const maxPanY = (baseH * (zoom.value - 1)) / 2
    panX.value = Math.min(maxPanX, Math.max(-maxPanX, touchOriginX + (t.clientX - touchStartX)))
    panY.value = Math.min(maxPanY, Math.max(-maxPanY, touchOriginY + (t.clientY - touchStartY)))
  }
}

function handlePaperTouchEnd(e: TouchEvent) {
  const isMobile = window.innerWidth <= 768
  if (touchMode === 'pinch' && isMobile && zoom.value < 1.01) {
    resetZoom(true)
  } else if (e.changedTouches.length === 1 && (touchMode === 'swipe' || touchMode === 'pan')) {
    const t = e.changedTouches[0]
    const dx = t.clientX - touchStartX
    const dy = t.clientY - touchStartY
    const absX = Math.abs(dx)
    const absY = Math.abs(dy)

    // 1) 手机端双击纸张：平滑放大至 1.85 倍 / 再次双击恢复默认大小
    if (isMobile && started.value && absX < 14 && absY < 14) {
      const now = Date.now()
      if (
        now - lastPaperTapTime < 280 &&
        Math.hypot(t.clientX - lastPaperTapX, t.clientY - lastPaperTapY) < 40
      ) {
        lastPaperTapTime = 0
        suppressNextPaperClick = true
        if (zoom.value > 1.05) {
          resetZoom(true)
        } else {
          const targetZoom = 1.85
          const stack = stackRef.value
          if (stack) {
            const rect = stack.getBoundingClientRect()
            const relX = t.clientX - (rect.left + rect.width / 2)
            const relY = t.clientY - (rect.top + rect.height / 2)
            const maxPanX = (rect.width * (targetZoom - 1)) / 2
            const maxPanY = (rect.height * (targetZoom - 1)) / 2
            const nextPanX = Math.min(maxPanX, Math.max(-maxPanX, -relX * (targetZoom - 1)))
            const nextPanY = Math.min(maxPanY, Math.max(-maxPanY, -relY * (targetZoom - 1)))
            animatePaperZoom(targetZoom, nextPanX, nextPanY)
          } else {
            animatePaperZoom(targetZoom, 0, 0)
          }
        }
        touchMode = 'none'
        return
      }
      lastPaperTapTime = now
      lastPaperTapX = t.clientX
      lastPaperTapY = t.clientY
    }

    // 2) 100% 缩放态手势：左右滑翻页，手机端上下滑丝滑切换开屏/工作区
    if (touchMode === 'swipe') {
      if (isMobile && absY > 44 && absY > absX * 1.3) {
        if (!started.value && dy < 0) {
          suppressNextPaperClick = true
          enterWorkspace()
        } else if (started.value && !mobileRightOpen.value && !activeLeftTool.value && dy > 0) {
          suppressNextPaperClick = true
          returnToIntro()
        }
      } else if (started.value && absX > 52 && absX > absY * 1.4) {
        if (dx < 0 && !isLastPage.value) goNextPage(false)
        else if (dx > 0 && hasPrevPage.value) goPrevPage(false)
      }
    }
  }
  touchMode = 'none'
}

let focusTimer: ReturnType<typeof setTimeout> | null = null

function handlePaperClick() {
  if (suppressNextPaperClick) {
    suppressNextPaperClick = false
    return
  }
  if (didDrag) {
    didDrag = false
    return
  }
  if (focusTimer) {
    clearTimeout(focusTimer)
    focusTimer = null
  }
  if (started.value) {
    // 移动端保持底部工具栏常驻，点击纸张仅收起抽屉，不隐藏工具栏
    if (window.innerWidth <= 768) {
      activeLeftTool.value = null
      mobileRightOpen.value = false
      return
    }
    started.value = false
    activeLeftTool.value = null
    desktopSettingsOpen.value = false
    mobileRightOpen.value = false
    return
  }
  enterWorkspace()
}

function splitMaterialTitleAndBody(item: ShenlunMaterial): { title: string; body: string } {
  // 金句/规范词集合保持纯正文编号列表，不自动上浮标题
  if (item.category === '金句规范') {
    return { title: '', body: item.content }
  }
  const lines = item.content.replace(/\r\n?/g, '\n').split('\n')
  const firstRaw = lines[0] ?? ''
  const firstClean = firstRaw.replace(/^[\s　]+/, '').trimEnd()
  // 公文格式首行若已带居中标题（多个全角空格开头、短句非句号结尾、后面紧跟正文），自动抽入标题框
  if (
    lines.length >= 2 &&
    /^　{2,}/.test(firstRaw) &&
    firstClean.length >= 4 &&
    firstClean.length <= 24 &&
    !/[。！？；，、：:]$/.test(firstClean)
  ) {
    return { title: firstClean, body: lines.slice(1).join('\n') }
  }
  // 编者按顶格起笔，不强行设居中标题
  if (/^编者按[：:]/.test(firstClean)) {
    return { title: '', body: item.content }
  }
  const cleanMetaTitle = item.title.replace(/（千字范文）$/, '').trim()
  return { title: cleanMetaTitle, body: item.content }
}

function applyMaterial(item: ShenlunMaterial, mode: 'replace' | 'append' | 'new') {
  markMaterialPracticed(item.id)
  trackMaterialUsed(mode, item.category)
  const { title: matTitle, body: matBody } = splitMaterialTitleAndBody(item)
  const matKeywords = item.keywords?.length ? item.keywords.join(' · ') : ''
  const matCredit = item.credit?.trim() || ''
  if (mode === 'new') {
    const prevSnapshot = doc.value
    const prevNum = currentIndex.value + 1
    articles.value.push({
      id: nextArticleId++,
      title: matTitle,
      text: matBody,
      extraBlankPages: 0,
      keywords: matKeywords,
      credit: matCredit,
    })
    activeRightTab.value = 'content'
    nextTick(() => {
      // 跳到新篇第一页
      let startIdx = 0
      for (let i = 0; i < articles.value.length - 1; i++) {
        startIdx += articleLayouts.value[i].pages.length
      }
      currentIndex.value = startIdx
      triggerSheetDraw('right', prevSnapshot, prevNum)
    })
    return
  }
  if (mode === 'append') {
    const existing = currentText.value.replace(/\s+$/, '')
    currentText.value = existing ? `${existing}\n${matBody}` : matBody
    const art = articles.value[currentSheet.value.articleIndex]
    if (art && !art.title?.trim() && matTitle) {
      art.title = matTitle
    }
    if (art && !art.keywords?.trim() && matKeywords) {
      art.keywords = matKeywords
    }
    if (art && !art.credit?.trim() && matCredit) {
      art.credit = matCredit
    }
    activeRightTab.value = 'content'
    if (window.innerWidth > 768) {
      nextTick(() => textareaRef.value?.focus({ preventScroll: true }))
    }
    return
  }
  currentText.value = matBody
  const art = articles.value[currentSheet.value.articleIndex]
  if (art) {
    art.title = matTitle
    art.keywords = matKeywords
    art.credit = matCredit
  }
  activeRightTab.value = 'content'
  if (window.innerWidth > 768) {
    nextTick(() => textareaRef.value?.focus({ preventScroll: true }))
  }
}

function selectLeftTool(id: LeftTool) {
  started.value = true
  desktopSettingsOpen.value = false
  if (activeLeftTool.value === id) {
    activeLeftTool.value = null
    return
  }
  activeLeftTool.value = id
}

function toggleDesktopSettings() {
  started.value = true
  activeLeftTool.value = null
  desktopSettingsOpen.value = !desktopSettingsOpen.value
}

function closeLeftSubpanel() {
  activeLeftTool.value = null
  desktopSettingsOpen.value = false
}

function handleRightPanelInteract() {
  if (activeLeftTool.value || desktopSettingsOpen.value) {
    activeLeftTool.value = null
    desktopSettingsOpen.value = false
  }
}

function chooseFont(id: FontId) {
  fontUploadError.value = ''
  currentFont.value = id
}

async function handleFontFileUpload(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  fontUploadError.value = ''
  fontUploading.value = true
  try {
    const added = await registerCustomFont(file)
    customFonts.value.unshift(added)
    fontOrder.value = [added.id, ...allFonts.value.map((f) => f.id).filter((id) => id !== added.id)]
    currentFont.value = added.id
  } catch (err) {
    fontUploadError.value = err instanceof Error ? err.message : '字体导入失败'
  } finally {
    fontUploading.value = false
  }
}

function handleDeleteFont(font: FontOption) {
  if (allFonts.value.length <= 1) return
  if (revealedFontId.value === font.id) revealedFontId.value = null

  if (font.isCustom) {
    customFonts.value = customFonts.value.filter((f) => f.id !== font.id)
    removeCustomFont(font.id)
  } else if (!hiddenBuiltInFonts.value.includes(font.id)) {
    hiddenBuiltInFonts.value = [...hiddenBuiltInFonts.value, font.id]
  }

  fontOrder.value = fontOrder.value.filter((id) => id !== font.id)

  if (currentFont.value === font.id) {
    const fallback = allFonts.value[0]?.id ?? 'maoken'
    currentFont.value = fallback
  }
}

function restoreDefaultFonts() {
  hiddenBuiltInFonts.value = []
}

function handleFontDragStart(e: DragEvent, id: FontId) {
  draggingFontId.value = id
  revealedFontId.value = null
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', id)
  }
}

function handleFontDragEnter(targetId: FontId) {
  const fromId = draggingFontId.value
  if (!fromId || fromId === targetId) return
  const ids = allFonts.value.map((f) => f.id)
  const fromIdx = ids.indexOf(fromId)
  const toIdx = ids.indexOf(targetId)
  if (fromIdx === -1 || toIdx === -1) return
  ids.splice(fromIdx, 1)
  ids.splice(toIdx, 0, fromId)
  fontOrder.value = ids
}

function handleFontDragEnd() {
  draggingFontId.value = null
}

function collapseToPaper() {
  started.value = false
  activeLeftTool.value = null
  desktopSettingsOpen.value = false
}

const hasAnyTextToSave = computed(() =>
  articles.value.some((a) => a.text.trim().length > 0 || (a.title?.trim().length ?? 0) > 0),
)

function persistSavedDrafts() {
  try {
    localStorage.setItem(SAVED_DRAFTS_STORAGE_KEY, JSON.stringify(savedDrafts.value))
  } catch {
    // 忽略本地存储空间限制
  }
}

function formatDraftTime(ts: number): string {
  const d = new Date(ts)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

function saveCurrentToDrafts() {
  if (!hasAnyTextToSave.value) return
  const firstWithTitle = articles.value.find((a) => a.title?.trim().length)?.title?.trim() ?? ''
  const firstNonEmpty = articles.value.find((a) => a.text.trim().length > 0)?.text ?? ''
  const compact = firstNonEmpty.replace(/[\s\u3000]+/g, ' ').trim()
  const titleSource = firstWithTitle || compact
  const title = titleSource.slice(0, 16) + (titleSource.length > 16 ? '…' : '') || '未命名草稿'
  const preview = compact.slice(0, 64) + (compact.length > 64 ? '…' : '')
  const charCount = articles.value.reduce(
    (sum, a) => sum + ((a.title ?? '') + a.text).replace(/[\s\u3000]+/g, '').length,
    0,
  )
  const snapshot: SavedDraftItem = {
    id: `draft-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title,
    preview,
    articles: articles.value.map((a) => ({
      id: a.id,
      title: a.title,
      text: a.text,
      extraBlankPages: a.extraBlankPages,
      keywords: a.keywords,
      credit: a.credit,
    })),
    currentIndex: currentIndex.value,
    font: currentFont.value,
    ink: ink.value,
    gridTheme: gridTheme.value,
    pageCount: totalPages.value,
    charCount,
    savedAt: Date.now(),
  }
  savedDrafts.value = [snapshot, ...savedDrafts.value].slice(0, 50)
  persistSavedDrafts()
  trackEvent('draft_saved', { pages: totalPages.value })
  draftSavedFeedback.value = true
  if (draftFeedbackTimer) clearTimeout(draftFeedbackTimer)
  draftFeedbackTimer = setTimeout(() => {
    draftSavedFeedback.value = false
    draftFeedbackTimer = null
  }, 1800)
}

function loadSavedDraftItem(item: SavedDraftItem) {
  if (revealedDraftId.value === item.id) {
    revealedDraftId.value = null
    return
  }
  const cloned = item.articles.map((a, idx) => ({
    id: idx + 1,
    title: a.title ?? '',
    text: a.text,
    extraBlankPages: a.extraBlankPages,
    keywords: a.keywords ?? '',
    credit: a.credit ?? '',
  }))
  nextArticleId = cloned.length + 1
  articles.value = cloned
  currentIndex.value = Math.min(Math.max(0, item.currentIndex), Math.max(0, cloned.length - 1))
  if (allFonts.value.some((f) => f.id === item.font)) {
    currentFont.value = item.font
  }
  ink.value = item.ink
  gridTheme.value = item.gridTheme
  activeRightTab.value = 'content'
  trackStartEdit('draft')
}

function removeSavedDraft(id: string) {
  savedDrafts.value = savedDrafts.value.filter((d) => d.id !== id)
  if (revealedDraftId.value === id) revealedDraftId.value = null
  persistSavedDrafts()
}

function confirmDeleteFont(font: FontOption) {
  openConfirmDialog({
    title: '删除字体',
    message: font.isCustom
      ? `确定删除本地字体「${font.name}」吗？删除后需重新上传。`
      : `确定隐藏内置字体「${font.name}」吗？之后可点击「恢复默认」找回。`,
    confirmText: '确认删除',
    onConfirm: () => handleDeleteFont(font),
  })
}

function confirmDeleteDraft(item: SavedDraftItem) {
  openConfirmDialog({
    title: '删除草稿',
    message: `确定删除草稿「${item.title}」吗？删除后无法恢复。`,
    confirmText: '确认删除',
    onConfirm: () => removeSavedDraft(item.id),
  })
}

function confirmDeletePortal(site: PortalItem) {
  openConfirmDialog({
    title: '删除常用网站',
    message: `确定删除「${site.name}」吗？`,
    confirmText: '确认删除',
    onConfirm: () => removePortal(site.id),
  })
}

function confirmRemoveCurrentPage() {
  if (!canDeleteCurrent.value) return
  openConfirmDialog({
    title: '删除当前页',
    message: `确定删除第 ${currentIndex.value + 1} 页的内容吗？`,
    confirmText: '确认删除',
    onConfirm: () => removeCurrentPage(),
  })
}

let rowSwipeX = 0
let rowSwipeY = 0

function handleRowTouchStart(e: TouchEvent) {
  if (e.touches.length !== 1) return
  rowSwipeX = e.touches[0].clientX
  rowSwipeY = e.touches[0].clientY
}

function handleRowTouchEnd(e: TouchEvent, onReveal: () => void, onHide: () => void) {
  if (e.changedTouches.length !== 1) return
  const dx = e.changedTouches[0].clientX - rowSwipeX
  const dy = e.changedTouches[0].clientY - rowSwipeY
  if (Math.abs(dx) < 28 || Math.abs(dx) < Math.abs(dy) * 1.15) return
  if (dx < 0) onReveal()
  else onHide()
}

function isCenteredTitleLine(line: string): boolean {
  const trimmed = line.replace(/^[\s　]+/, '').trimEnd()
  if (!trimmed) return false
  if (centeredTitleSet.has(trimmed)) return true
  // 识别已手工/按钮居中过的标题行（段前 3 个及以上全角空格且总字数不足一行）
  if (/^　{3,}/.test(line)) {
    const check = layoutShenlun(trimmed)
    if (check.overflowCount === 0 && check.usedCells < SHENLUN.cols) {
      return true
    }
  }
  return false
}

function formatParagraphs(text: string, preserveCenteredTitles = false): string {
  return sanitizeShenlunText(text)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => {
      const cleanedEnd = line.trimEnd()
      if (!cleanedEnd.trim()) return ''
      if (preserveCenteredTitles && isCenteredTitleLine(cleanedEnd)) {
        return cleanedEnd
      }
      const stripped = cleanedEnd.replace(/^[\s　]+/, '')
      return `　　${stripped}`
    })
    .filter((line) => line.length > 0)
    .join('\n')
}

function showTitleHint(msg: string) {
  titleHint.value = msg
  if (titleHintTimer) clearTimeout(titleHintTimer)
  titleHintTimer = setTimeout(() => {
    titleHint.value = ''
    titleHintTimer = null
  }, 2600)
}

function centerCurrentTitleLine() {
  const el = textareaRef.value
  const val = currentText.value
  if (!val.trim()) return

  const cursor = el ? (el.selectionStart ?? 0) : 0
  const lines = val.replace(/\r\n?/g, '\n').split('\n')

  // 定位当前光标所在行；若当前行为空则回退到首条非空行
  let targetLineIdx = 0
  let acc = 0
  for (let i = 0; i < lines.length; i++) {
    const lineEnd = acc + lines[i].length
    if (cursor <= lineEnd) {
      targetLineIdx = i
      break
    }
    acc = lineEnd + 1
  }
  if (!lines[targetLineIdx]?.trim()) {
    const firstNonEmpty = lines.findIndex((l) => l.trim().length > 0)
    if (firstNonEmpty === -1) return
    targetLineIdx = firstNonEmpty
  }

  const raw = sanitizeShenlunText(lines[targetLineIdx]).replace(/^[\s　]+/, '').trimEnd()
  if (!raw) return

  const measured = layoutShenlun(raw)
  if (measured.overflowCount > 0 || measured.usedCells >= SHENLUN.cols) {
    showTitleHint('标题需少于一行（25 格）才能居中')
    return
  }

  const prevTitle = currentTitle.value.trim()
  currentTitle.value = raw
  titleHint.value = ''

  // 从正文框移除该行（若原标题栏已有内容，则退回至正文首行避免丢字）
  lines.splice(targetLineIdx, 1)
  if (prevTitle && prevTitle !== raw) {
    lines.unshift(`　　${prevTitle}`)
  }
  currentText.value = lines.join('\n').replace(/^\n+/, '')
}

function demoteTitleToBody() {
  const t = currentTitle.value.trim()
  if (!t) return
  const existing = currentText.value
  currentText.value = existing ? `　　${t}\n${existing}` : `　　${t}`
  currentTitle.value = ''
  nextTick(() => textareaRef.value?.focus({ preventScroll: true }))
}

// 修复鼠标在文稿框内向左拖选段前空格时，移出左边界导致选不中空格或弹回选中后面文字的浏览器行为
let taSelectDragging = false
let taDragAnchor = 0

function handleTextareaMouseDown() {
  const el = textareaRef.value
  if (!el) return
  taSelectDragging = true
  requestAnimationFrame(() => {
    if (taSelectDragging && textareaRef.value) {
      taDragAnchor = textareaRef.value.selectionStart ?? 0
    }
  })
  window.addEventListener('mousemove', handleTextareaDragMove)
  window.addEventListener('mouseup', handleTextareaDragEnd)
}

function handleTextareaDragMove(e: MouseEvent) {
  if (!taSelectDragging) return
  const el = textareaRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  // 当鼠标拖到输入框左缘（含内边距区域）及以左时，强制向左选到行首/文首，防止弹回选中后面文字
  if (e.clientX <= rect.left + 14) {
    const val = el.value
    const anchor = Math.min(taDragAnchor, val.length)
    let targetStart = 0
    if (e.clientY > rect.top + 38) {
      // 定位锚点所在段落的段首（紧跟上一换行符之后，包含全部段前空格）
      const prevNl = val.lastIndexOf('\n', Math.max(0, anchor - 1))
      targetStart = prevNl === -1 ? 0 : prevNl + 1
    }
    if (anchor >= targetStart) {
      el.setSelectionRange(targetStart, anchor, 'backward')
    }
  }
}

function handleTextareaDragEnd() {
  taSelectDragging = false
  window.removeEventListener('mousemove', handleTextareaDragMove)
  window.removeEventListener('mouseup', handleTextareaDragEnd)
}

function handlePaste(e: ClipboardEvent) {
  const rawPasted = e.clipboardData?.getData('text/plain')
  if (!rawPasted) return

  const pasted = sanitizeShenlunText(rawPasted)
  const el = textareaRef.value
  const start = el?.selectionStart ?? 0
  const end = el?.selectionEnd ?? currentText.value.length
  const before = currentText.value.slice(0, start)
  const after = currentText.value.slice(end)

  const hasNewline = /[\r\n]/.test(pasted)
  const isWholeBox = start === 0 && end === currentText.value.length
  const atLineStart = start === 0 || before.endsWith('\n')

  // 行中粘贴单个词组时不强行加段首缩进，但仍清理非申论装饰符号
  if (!hasNewline && !isWholeBox && !atLineStart) {
    if (pasted !== rawPasted) {
      e.preventDefault()
      currentText.value = before + pasted + after
      const nextCursor = before.length + pasted.length
      nextTick(() => {
        el?.focus({ preventScroll: true })
        el?.setSelectionRange(nextCursor, nextCursor)
      })
    }
    return
  }

  e.preventDefault()

  // 整篇粘贴到空正文框时（>=2 行）：保守自动提取「关键词：」行与首行标题（宁漏勿错）
  let bodyToFormat = pasted
  if (isWholeBox && !currentText.value.trim() && hasNewline) {
    const rawLines = pasted
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .filter((l) => l.trim().length > 0)

    if (rawLines.length >= 2) {
      // 1) 检查前 3 行内是否有明确的「关键词：/核心词：」行
      const kwIdx = rawLines
        .slice(0, 3)
        .findIndex((l) => /^[\s　]*(?:关键词|核心词)[：:]\s*\S+/.test(l) && l.trim().length <= 60)
      if (kwIdx !== -1) {
        if (!currentKeywords.value.trim()) {
          const extractedKw = rawLines[kwIdx]
            .replace(/^[\s　]*(?:关键词|核心词)[：:]\s*/, '')
            .trim()
          currentKeywords.value = extractedKw
        }
        rawLines.splice(kwIdx, 1)
      }

      // 2) 保守判断首行是否为文章标题（5 条同时满足才自动上浮，否则留在正文）
      if (rawLines.length >= 2 && !currentTitle.value.trim()) {
        const firstRaw = rawLines[0]
        const hasIndent = /^[\s　]{2,}/.test(firstRaw)
        const firstTrim = firstRaw.trim()
        const looksLikeTitle =
          !hasIndent &&
          firstTrim.length >= 4 &&
          firstTrim.length <= 24 &&
          !/[。，；、：:]$/.test(firstTrim) &&
          !/^(?:[一二三四五六七八九十]+、|\d+\.|（[一二三四五六七八九十]+）|编者按|各位|尊敬的|广大)/.test(
            firstTrim,
          )
        if (looksLikeTitle) {
          const measured = layoutShenlun(firstTrim)
          if (measured.overflowCount === 0 && measured.usedCells > 0 && measured.usedCells < SHENLUN.cols) {
            currentTitle.value = firstTrim
            rawLines.shift()
          }
        }
      }

      bodyToFormat = rawLines.join('\n')
    }
  }

  const formatted = formatParagraphs(bodyToFormat, false)
  const nextVal = before + formatted + after
  currentText.value = nextVal

  const nextCursor = before.length + formatted.length
  nextTick(() => {
    el?.focus({ preventScroll: true })
    el?.setSelectionRange(nextCursor, nextCursor)
  })
}

function handleTextareaEnter(e: KeyboardEvent) {
  if (e.isComposing) return
  const el = textareaRef.value
  if (!el) return
  e.preventDefault()
  const start = el.selectionStart ?? currentText.value.length
  const end = el.selectionEnd ?? start
  const val = currentText.value
  const insert = '\n　　'
  currentText.value = val.slice(0, start) + insert + val.slice(end)
  const nextPos = start + insert.length
  nextTick(() => {
    el.setSelectionRange(nextPos, nextPos)
    syncMobilePaperFocus()
  })
}

function indentParagraphs() {
  if (!currentText.value.trim()) return
  currentText.value = formatParagraphs(currentText.value, true)
  nextTick(() => syncMobilePaperFocus())
}

function clearText() {
  currentTitle.value = ''
  currentKeywords.value = ''
  currentText.value = ''
  nextTick(() => textareaRef.value?.focus())
}

async function generatePdfBytes(): Promise<Uint8Array> {
  exportError.value = ''
  await Promise.all([loadFont('maoken'), loadFont(currentFont.value)])
  const allDocs = pageDocs.value
  const { shapes: latestShapes } = await extractCharOutlines(allDocs, currentFont.value)

  const allSheets = flatSheets.value
  const pdfPages = await Promise.all(
    allSheets.map(async (sheet, idx) => ({
      doc: sheet.doc,
      markerPaths: await Promise.all(
        sheet.doc.markers.map(async (m) => ({
          path: await buildRightAlignedLabelPath(m.label, 2.0),
          x: m.x,
          y: m.y,
        })),
      ),
      headerRightPath: sheet.headerKeywordsLabel
        ? {
            path: await buildRightAlignedLabelPath(sheet.headerKeywordsLabel, 4.0),
            x: SHENLUN.x0 + SHENLUN.cols * SHENLUN.cell,
            y: 23.2,
          }
        : undefined,
      footerLeftPath: sheet.creditLabel
        ? {
            path: await buildLeftAlignedLabelPath(sheet.creditLabel, 3.4),
            x: SHENLUN.x0,
            y: 285.5,
          }
        : undefined,
      footerPath:
        allSheets.length > 1
          ? {
              path: await buildCenteredLabelPath(`— ${idx + 1} / ${allSheets.length} —`, 3.6),
              x: SHENLUN.pageW / 2,
              y: 285.5,
            }
          : undefined,
    })),
  )

  return new Promise((resolve, reject) => {
    const worker = new PdfWorker()
    worker.onmessage = (e: MessageEvent<{ bytes?: Uint8Array; error?: string }>) => {
      worker.terminate()
      if (e.data.error || !e.data.bytes) {
        reject(new Error(e.data.error || 'PDF 生成失败'))
      } else {
        resolve(e.data.bytes)
      }
    }
    worker.onerror = () => {
      worker.terminate()
      reject(new Error('PDF 导出线程异常，请重试'))
    }
    worker.postMessage({
      pages: pdfPages,
      shapes: latestShapes,
      ink: ink.value,
      gridTheme: gridTheme.value,
    })
  })
}

function formatTodayDate(): string {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function triggerAnchorDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  // 延长释放时间，避免手机浏览器确认下载弹窗时 blob 链接提前失效
  setTimeout(() => URL.revokeObjectURL(url), 120000)
}

function isMobileShareDevice(): boolean {
  return isMobileDevice
}

async function triggerMultiAnchorDownload(files: File[]) {
  for (let i = 0; i < files.length; i++) {
    triggerAnchorDownload(files[i], files[i].name)
    if (i < files.length - 1) {
      await new Promise((r) => setTimeout(r, 260))
    }
  }
}

async function deliverExportedFiles(
  files: File[],
  title: string,
  label: string,
  hint = '可直接发送微信或存入“文件”',
) {
  readyShareFile.value = null
  const totalBytes = files.reduce((sum, f) => sum + f.size, 0)

  // 手机端优先调用系统原生文件分享（支持一次分享多张 PNG 直接存入相册、直发微信或存“文件”）
  if (
    isMobileShareDevice() &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files })
  ) {
    try {
      await navigator.share({ files, title })
      return
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        readyShareFile.value = {
          files,
          title,
          label,
          sizeText: formatFileSize(totalBytes),
          hint,
        }
        return
      }
      // iOS Safari 异步生成耗时超过手势有效期时会抛 NotAllowedError：
      // 展示“文件已就绪，点击发送/保存”按钮，用户轻点一下即可 0ms 同步拉起原生文件分享
      readyShareFile.value = {
        files,
        title,
        label,
        sizeText: formatFileSize(totalBytes),
        hint,
      }
      return
    }
  }

  await triggerMultiAnchorDownload(files)
}

async function deliverExportedFile(
  blob: Blob,
  filename: string,
  mime: string,
  label: string,
  hint = '可直接发送微信或存入“文件”',
) {
  const file = new File([blob], filename, { type: mime })
  await deliverExportedFiles([file], filename, label, hint)
}

async function shareReadyFileNow() {
  const item = readyShareFile.value
  if (!item) return
  try {
    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: item.files })
    ) {
      await navigator.share({ files: item.files, title: item.title })
      return
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') return
  }
  await triggerMultiAnchorDownload(item.files)
}

async function downloadPdf() {
  if (exporting.value || exportingPng.value) return
  exporting.value = true
  try {
    const bytes = await generatePdfBytes()
    const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' })
    const filename = `长风贴-${totalPages.value}页-${formatTodayDate()}.pdf`
    await deliverExportedFile(blob, filename, 'application/pdf', `矢量 PDF（${totalPages.value} 页）`)
    recordPdfExport()
    trackExportSuccess('pdf', totalPages.value)
  } catch (err) {
    exportError.value = err instanceof Error ? err.message : 'PDF 导出失败'
  } finally {
    exporting.value = false
  }
}

async function printPdf() {
  if (exporting.value) return
  exporting.value = true
  try {
    const bytes = await generatePdfBytes()
    const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' })
    const url = URL.createObjectURL(blob)
    const win = window.open(url, '_blank')
    if (!win) {
      exportError.value = '浏览器拦截了打印窗口，请改用「下载 PDF」后打印'
      URL.revokeObjectURL(url)
      return
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000)
    recordPdfExport()
    trackExportSuccess('print', totalPages.value)
  } catch (err) {
    exportError.value = err instanceof Error ? err.message : '准备打印失败'
  } finally {
    exporting.value = false
  }
}

async function renderPageToPngBlob(
  pageDoc: ShenlunLayoutResult,
  latestShapes: Map<string, string>,
  markerPaths: { path: string; x: number; y: number }[],
  footerPath?: { path: string; x: number; y: number },
  headerRightPath?: { path: string; x: number; y: number },
  footerLeftPath?: { path: string; x: number; y: number },
): Promise<Blob> {
  // 200 DPI A4（1654 × 2339 px）：高清锐利无锯齿，纯白底 PNG 单页体积仅约 180–360 KB
  const widthPx = 1654
  const heightPx = 2339
  const theme = activeGridTheme.value
  const fill = charFillColor.value

  const markerSvg = markerPaths
    .filter((m) => m.path)
    .map((m) => `<path d="${m.path}" transform="translate(${m.x} ${m.y})"/>`)
    .join('')

  const headerRightSvg = headerRightPath?.path
    ? `<path d="${headerRightPath.path}" transform="translate(${headerRightPath.x} ${headerRightPath.y})"/>`
    : ''

  const footerLeftSvg = footerLeftPath?.path
    ? `<path d="${footerLeftPath.path}" transform="translate(${footerLeftPath.x} ${footerLeftPath.y})"/>`
    : ''

  const footerSvg = footerPath?.path
    ? `<path d="${footerPath.path}" transform="translate(${footerPath.x} ${footerPath.y})"/>`
    : ''

  const slotsSvg = pageDoc.slots
    .map((slot) => {
      const d = latestShapes.get(slot.ch)
      if (!d) return ''
      const tf =
        slot.scale && slot.scale !== 1
          ? `translate(${slot.x} ${slot.y}) scale(${slot.scale})`
          : `translate(${slot.x} ${slot.y})`
      return `<path d="${d}" transform="${tf}"/>`
    })
    .join('')

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${widthPx}" height="${heightPx}" viewBox="0 0 ${SHENLUN.pageW} ${SHENLUN.pageH}">`,
    `<rect width="${SHENLUN.pageW}" height="${SHENLUN.pageH}" fill="#ffffff"/>`,
    `<path d="${pageDoc.innerPath}" fill="none" stroke="${theme.color}" stroke-opacity="${theme.innerOpacity}" stroke-width="${GRID_STROKES.inner}"/>`,
    `<path d="${pageDoc.outerPath}" fill="none" stroke="${theme.color}" stroke-opacity="${theme.outerOpacity}" stroke-width="${GRID_STROKES.outer}"/>`,
    `<path d="${pageDoc.framePath}" fill="none" stroke="${theme.color}" stroke-opacity="${theme.frameOpacity}" stroke-width="${GRID_STROKES.frame}"/>`,
    `<g fill="${theme.color}" fill-opacity="${theme.markerOpacity}">${markerSvg}${headerRightSvg}${footerLeftSvg}${footerSvg}</g>`,
    `<g fill="${fill}">${slotsSvg}</g>`,
    `</svg>`,
  ].join('')

  const svgBlob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' })
  const svgUrl = URL.createObjectURL(svgBlob)

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('图片渲染失败，请重试'))
      el.src = svgUrl
    })

    const canvas = document.createElement('canvas')
    canvas.width = widthPx
    canvas.height = heightPx
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('浏览器不支持 Canvas 导出')

    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, widthPx, heightPx)
    ctx.drawImage(img, 0, 0, widthPx, heightPx)

    const outBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/png'),
    )
    if (!outBlob) throw new Error('生成 PNG 文件失败')
    return outBlob
  } finally {
    URL.revokeObjectURL(svgUrl)
  }
}

async function downloadPng() {
  if (exporting.value || exportingPng.value) return
  exportingPng.value = true
  exportError.value = ''
  try {
    await Promise.all([loadFont('maoken'), loadFont(currentFont.value)])
    const allDocs = pageDocs.value
    const { shapes: latestShapes } = await extractCharOutlines(allDocs, currentFont.value)
    const today = formatTodayDate()

    const allSheets = flatSheets.value
    if (allSheets.length === 1) {
      const sheet = allSheets[0]
      const pageDoc = sheet.doc
      const markerPaths = await Promise.all(
        pageDoc.markers.map(async (m) => ({
          path: await buildRightAlignedLabelPath(m.label, 2.0),
          x: m.x,
          y: m.y,
        })),
      )
      const headerRightPath = sheet.headerKeywordsLabel
        ? {
            path: await buildRightAlignedLabelPath(sheet.headerKeywordsLabel, 4.0),
            x: SHENLUN.x0 + SHENLUN.cols * SHENLUN.cell,
            y: 23.2,
          }
        : undefined
      const footerLeftPath = sheet.creditLabel
        ? {
            path: await buildLeftAlignedLabelPath(sheet.creditLabel, 3.4),
            x: SHENLUN.x0,
            y: 285.5,
          }
        : undefined
      const blob = await renderPageToPngBlob(
        pageDoc,
        latestShapes,
        markerPaths,
        undefined,
        headerRightPath,
        footerLeftPath,
      )
      const filename = `长风贴-${today}.png`
      await deliverExportedFile(blob, filename, 'image/png', '高清 PNG 图片', '可直接存入相册或发送微信')
    } else if (isMobileShareDevice()) {
      // 手机端多页直接导出为多张 PNG 图片（免解压，可直接批量存入相册或分享）
      const pngFiles: File[] = []
      for (let i = 0; i < allSheets.length; i++) {
        const sheet = allSheets[i]
        const pageDoc = sheet.doc
        const markerPaths = await Promise.all(
          pageDoc.markers.map(async (m) => ({
            path: await buildRightAlignedLabelPath(m.label, 2.0),
            x: m.x,
            y: m.y,
          })),
        )
        const headerRightPath = sheet.headerKeywordsLabel
          ? {
              path: await buildRightAlignedLabelPath(sheet.headerKeywordsLabel, 4.0),
              x: SHENLUN.x0 + SHENLUN.cols * SHENLUN.cell,
              y: 23.2,
            }
          : undefined
        const footerLeftPath = sheet.creditLabel
          ? {
              path: await buildLeftAlignedLabelPath(sheet.creditLabel, 3.4),
              x: SHENLUN.x0,
              y: 285.5,
            }
          : undefined
        const footerPath = {
          path: await buildCenteredLabelPath(`— ${i + 1} / ${allSheets.length} —`, 3.6),
          x: SHENLUN.pageW / 2,
          y: 285.5,
        }
        const blob = await renderPageToPngBlob(
          pageDoc,
          latestShapes,
          markerPaths,
          footerPath,
          headerRightPath,
          footerLeftPath,
        )
        pngFiles.push(
          new File([blob], `长风贴-${today}-第${i + 1}页.png`, { type: 'image/png' }),
        )
      }
      await deliverExportedFiles(
        pngFiles,
        `长风贴-${allSheets.length}页-${today}`,
        `高清 PNG 图片（${allSheets.length} 张）`,
        '可直接批量存入相册或发送微信',
      )
    } else {
      const entries: { name: string; data: Uint8Array }[] = []
      for (let i = 0; i < allSheets.length; i++) {
        const sheet = allSheets[i]
        const pageDoc = sheet.doc
        const markerPaths = await Promise.all(
          pageDoc.markers.map(async (m) => ({
            path: await buildRightAlignedLabelPath(m.label, 2.0),
            x: m.x,
            y: m.y,
          })),
        )
        const headerRightPath = sheet.headerKeywordsLabel
          ? {
              path: await buildRightAlignedLabelPath(sheet.headerKeywordsLabel, 4.0),
              x: SHENLUN.x0 + SHENLUN.cols * SHENLUN.cell,
              y: 23.2,
            }
          : undefined
        const footerLeftPath = sheet.creditLabel
          ? {
              path: await buildLeftAlignedLabelPath(sheet.creditLabel, 3.4),
              x: SHENLUN.x0,
              y: 285.5,
            }
          : undefined
        const footerPath = {
          path: await buildCenteredLabelPath(`— ${i + 1} / ${allSheets.length} —`, 3.6),
          x: SHENLUN.pageW / 2,
          y: 285.5,
        }
        const blob = await renderPageToPngBlob(
          pageDoc,
          latestShapes,
          markerPaths,
          footerPath,
          headerRightPath,
          footerLeftPath,
        )
        const buf = await blob.arrayBuffer()
        entries.push({
          name: `长风贴-第${i + 1}页.png`,
          data: new Uint8Array(buf),
        })
      }
      const zipBytes = buildStoreZip(entries)
      const zipBlob = new Blob([zipBytes.buffer as ArrayBuffer], { type: 'application/zip' })
      const filename = `长风贴-${allDocs.length}页-${today}.zip`
      await deliverExportedFile(
        zipBlob,
        filename,
        'application/zip',
        `高清 PNG 压缩包（${allDocs.length} 页）`,
      )
    }

    trackExportSuccess('png', allDocs.length)
  } catch (err) {
    exportError.value = err instanceof Error ? err.message : 'PNG 导出失败'
  } finally {
    exportingPng.value = false
  }
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    if (tourActive.value) {
      finishOnboardingTour()
      return
    }
    if (brandMenuOpen.value) {
      closeBrandMenu()
      return
    }
    if (desktopSettingsOpen.value) {
      desktopSettingsOpen.value = false
      return
    }
    if (started.value) {
      collapseToPaper()
    }
  }
}

function handleWindowResize() {
  if (tourActive.value) {
    updateTourRect()
  }
}

onMounted(() => {
  trackVisit()
  void loadDailyMaterials()
  void loadLibraryMaterials()
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('resize', handleWindowResize)
  loadFont('maoken').catch((err) => {
    fontError.value = err instanceof Error ? err.message : '字体加载失败'
  })
  restoreCustomFonts().then((list) => {
    customFonts.value = list
    if (pendingSavedCustomFont && list.some((f) => f.id === pendingSavedCustomFont)) {
      currentFont.value = pendingSavedCustomFont
    }
  })
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('resize', handleWindowResize)
  window.removeEventListener('mousemove', handleWindowMouseMove)
  window.removeEventListener('mouseup', handleWindowMouseUp)
  window.removeEventListener('mousemove', handleTextareaDragMove)
  window.removeEventListener('mouseup', handleTextareaDragEnd)
  if (drawTimer) clearTimeout(drawTimer)
  if (deleteTimer) clearTimeout(deleteTimer)
  if (focusTimer) clearTimeout(focusTimer)
  if (resetZoomTimer) clearTimeout(resetZoomTimer)
  if (wheelResetTimer) clearTimeout(wheelResetTimer)
  if (saveDraftTimer) clearTimeout(saveDraftTimer)
  if (undoToastTimer) clearTimeout(undoToastTimer)
  if (draftFeedbackTimer) clearTimeout(draftFeedbackTimer)
  if (titleHintTimer) clearTimeout(titleHintTimer)
  if (tourTimer) clearTimeout(tourTimer)
})
</script>

<template>
  <main
    class="stage"
    :class="{
      'is-intro': !introDismissed,
      'is-started': started,
      'is-sub-open': started && (!!activeLeftTool || desktopSettingsOpen),
      'is-mobile-right-open': started && mobileRightOpen,
    }"
  >
    <!-- 全页面左上角常驻：白底钢笔 Logo + 长风贴（点击展开二级菜单：新手引导与意见反馈） -->
    <header class="corner-brand" aria-label="长风贴">
      <button
        type="button"
        class="corner-brand-btn"
        :class="{ 'is-open': brandMenuOpen }"
        :aria-expanded="brandMenuOpen"
        aria-haspopup="menu"
        title="点击查看新手引导与意见反馈"
        @click.stop="toggleBrandMenu"
      >
        <div class="corner-logo" aria-hidden="true">
          <svg
            class="brand-mark"
            viewBox="0 0 32 32"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path
              d="M16 4.5L23.2 15.8L20.1 23.8H11.9L8.8 15.8L16 4.5Z"
              stroke="#1b1b19"
              stroke-width="1.6"
              stroke-linejoin="round"
            />
            <path
              d="M16 4.5V14.6"
              stroke="#1b1b19"
              stroke-width="1.4"
              stroke-linecap="round"
            />
            <circle cx="16" cy="16.4" r="1.7" fill="#c85a4d" />
            <path
              d="M11.6 26.8H20.4"
              stroke="#1b1b19"
              stroke-width="1.6"
              stroke-linecap="round"
              stroke-opacity="0.75"
            />
          </svg>
        </div>
        <span class="corner-brand-cn">长风贴</span>
        <ChevronDown class="corner-brand-caret" :size="14" :stroke-width="2" />
      </button>

      <transition name="brand-pop">
        <div
          v-if="brandMenuOpen"
          class="brand-menu"
          role="menu"
          aria-label="长风贴菜单"
          @click.stop
        >
          <div class="brand-menu-head">
            <span class="brand-menu-title">长风贴</span>
            <span class="brand-menu-sub">国考标准 25 格 · 1:1 矢量申论字帖</span>
          </div>

          <div class="brand-menu-divider" />

          <button
            type="button"
            class="brand-menu-item"
            role="menuitem"
            @click="openTourManually"
          >
            <span class="brand-menu-icon">
              <HelpCircle :size="15" :stroke-width="1.9" />
            </span>
            <span class="brand-menu-copy">
              <strong>新手引导</strong>
              <small>3 步快速上手书写与导出</small>
            </span>
          </button>

          <a
            href="https://xhslink.com/o/7Z7XhlXDZ28"
            target="_blank"
            rel="noopener noreferrer"
            class="brand-menu-item is-feedback"
            role="menuitem"
            @click="closeBrandMenu"
          >
            <span class="xhs-logo-badge" aria-hidden="true">小红书</span>
            <span class="brand-menu-copy">
              <strong>意见反馈</strong>
              <small>提建议或联系作者</small>
            </span>
            <ArrowUpRight :size="14" class="brand-menu-arrow" />
          </a>
        </div>
      </transition>
    </header>

    <!-- 品牌菜单点击外部关闭遮罩 -->
    <div
      v-if="brandMenuOpen"
      class="brand-menu-backdrop"
      aria-hidden="true"
      @click="closeBrandMenu"
    />

    <!-- 移动端顶部右侧轻量状态：页码、缩放重置与新手引导入口（导出 2 次 PDF 后收纳至左上角品牌菜单） -->
    <div
      v-if="started && (totalPages > 1 || zoom !== 1 || showStandaloneGuideEntry)"
      class="mobile-top-status"
    >
      <span v-if="totalPages > 1" class="mobile-page-pill">
        {{ currentIndex + 1 }} / {{ totalPages }}
      </span>
      <button
        v-if="zoom !== 1"
        type="button"
        class="mobile-zoom-pill"
        @click="resetZoom(true)"
      >
        {{ Math.round(zoom * 100) }}%
      </button>
      <button
        v-if="showStandaloneGuideEntry"
        type="button"
        class="mobile-guide-pill"
        aria-label="重新查看新手引导"
        @click="openTourManually"
      >
        <HelpCircle :size="14" :stroke-width="2" />
        <span>引导</span>
      </button>
    </div>

    <!-- 开屏上方引导区（位于纸张图层之下，点击纸张后由上升的纸张物理覆盖并永久隐去） -->
    <section class="hero-intro" :class="{ 'is-dismissed': introDismissed }" aria-hidden="false">
      <h1 class="hero-ruby-title" aria-label="长风贴">
        <span class="hero-ruby-unit">
          <span class="hero-pinyin">Cháng</span>
          <span class="hero-char">长</span>
        </span>
        <span class="hero-ruby-unit">
          <span class="hero-pinyin">Fēng</span>
          <span class="hero-char">风</span>
        </span>
        <span class="hero-ruby-unit">
          <span class="hero-pinyin">Tiè</span>
          <span class="hero-char">贴</span>
        </span>
      </h1>
      <p class="hero-slogan">纸上的申论<span class="hero-sep">　</span>从这里开始</p>
      <p class="hero-desc">
        面向考公考编的极简申论字帖 · 国考标准 25 格 · 1:1 矢量印出
      </p>
      <p class="hero-cta">点击纸张，开始书写</p>
      <svg
        class="hero-loop-arrow"
        viewBox="0 0 64 76"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <path
          class="arrow-stem"
          d="M34 4 C46 14, 52 28, 42 36 C32 43, 18 35, 21 24 C24 14, 38 18, 34 42 C32 52, 32 60, 32 68"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
        <path
          class="arrow-head"
          d="M25.5 60.5 L32 69 L38.5 60.5"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
    </section>

    <!-- 初始态左右两侧由上到下缓慢滚动的考公/家国情怀语录（点击纸张展开后柔和隐去） -->
    <div class="ambient-quotes" :class="{ 'is-hidden': started }" aria-hidden="true">
      <div class="quote-side is-left">
        <div
          v-for="(col, cIdx) in leftQuoteCols"
          :key="'l' + cIdx"
          class="quote-col"
          :class="`is-col-${cIdx}`"
          :style="{
            '--dur': leftColTiming[cIdx].dur,
            '--delay': leftColTiming[cIdx].delay,
          }"
        >
          <div class="quote-track">
            <span v-for="(q, i) in col" :key="'a' + i" class="quote-item">{{ q }}</span>
            <span v-for="(q, i) in col" :key="'b' + i" class="quote-item">{{ q }}</span>
          </div>
        </div>
      </div>

      <div class="quote-side is-right">
        <div
          v-for="(col, cIdx) in rightQuoteCols"
          :key="'r' + cIdx"
          class="quote-col"
          :class="`is-col-${cIdx}`"
          :style="{
            '--dur': rightColTiming[cIdx].dur,
            '--delay': rightColTiming[cIdx].delay,
          }"
        >
          <div class="quote-track">
            <span v-for="(q, i) in col" :key="'a' + i" class="quote-item">{{ q }}</span>
            <span v-for="(q, i) in col" :key="'b' + i" class="quote-item">{{ q }}</span>
          </div>
        </div>
      </div>
    </div>

    <!-- 左侧：电脑端全高悬浮玻璃侧边栏（顶部 Logo 预留，上部三功能带滑块，底部设置与引导不触发滑块） -->
    <aside class="left-rail" :aria-hidden="!started">
      <div class="rail-center">
        <nav class="rail-nav" aria-label="工具栏">
          <!-- 顶部 Logo（暂不绑定点击，预留后期适用人群切换） -->
          <div class="rail-brand" aria-label="长风贴">
            <div class="rail-logo-box" aria-hidden="true">
              <svg
                class="brand-mark"
                viewBox="0 0 32 32"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                <path
                  d="M16 4.5L23.2 15.8L20.1 23.8H11.9L8.8 15.8L16 4.5Z"
                  stroke="#1b1b19"
                  stroke-width="1.6"
                  stroke-linejoin="round"
                />
                <path
                  d="M16 4.5V14.6"
                  stroke="#1b1b19"
                  stroke-width="1.4"
                  stroke-linecap="round"
                />
                <circle cx="16" cy="16.4" r="1.7" fill="#c85a4d" />
                <path
                  d="M11.6 26.8H20.4"
                  stroke="#1b1b19"
                  stroke-width="1.6"
                  stroke-linecap="round"
                  stroke-opacity="0.75"
                />
              </svg>
            </div>
          </div>

          <div class="rail-divider" aria-hidden="true" />

          <!-- 上部核心功能区：滑块仅在字体 / 描红 / 导出三者之间滑动 -->
          <div class="rail-tools-group">
            <div
              class="rail-indicator"
              :class="{ 'is-visible': activeToolIndex >= 0 }"
              :style="{ transform: `translate3d(0, ${lastToolIndex * 54}px, 0)` }"
            />
            <button
              v-for="tool in leftTools"
              :key="tool.id"
              type="button"
              class="rail-btn"
              :class="{ 'is-active': activeLeftTool === tool.id }"
              :data-tour="`desktop-${tool.id}`"
              @click="selectLeftTool(tool.id)"
            >
              <Type v-if="tool.id === 'font'" :size="18" :stroke-width="1.8" />
              <Droplets v-else-if="tool.id === 'ink'" :size="18" :stroke-width="1.8" />
              <Download v-else :size="18" :stroke-width="1.8" />
              <span>{{ tool.label }}</span>
            </button>
          </div>

          <!-- 底部区域：缩放复位（缩放时显现）+ 设置 + 引导（不触发滑块，仅切换页面/弹窗） -->
          <div class="rail-bottom-group">
            <transition name="fade-pill">
              <button
                v-if="Math.abs(zoom - 1) > 0.01"
                type="button"
                class="rail-zoom-pill"
                title="点击恢复 100%"
                @click="resetZoom(true)"
              >
                {{ Math.round(zoom * 100) }}%
              </button>
            </transition>

            <div class="rail-divider" aria-hidden="true" />

            <button
              type="button"
              class="rail-utility-btn"
              :class="{ 'is-open': desktopSettingsOpen }"
              title="设置与意见反馈"
              @click="toggleDesktopSettings"
            >
              <Settings :size="17" :stroke-width="1.8" />
              <span>设置</span>
            </button>

            <button
              type="button"
              class="rail-utility-btn"
              title="重新查看新手引导"
              @click="openTourManually"
            >
              <HelpCircle :size="17" :stroke-width="1.8" />
              <span>引导</span>
            </button>
          </div>
        </nav>

        <!-- 电脑端底部「设置」独立二级面板（含意见反馈，不触发主功能滑块） -->
        <transition name="pop-left-bottom">
          <div
            v-if="started && desktopSettingsOpen"
            class="left-subpanel is-settings-panel"
            @click.stop
          >
            <div class="subpanel-head">
              <div class="subpanel-title-wrap">
                <span>设置</span>
              </div>
              <button
                type="button"
                class="subpanel-close"
                aria-label="收起设置"
                @click="desktopSettingsOpen = false"
              >
                <X :size="14" />
              </button>
            </div>

            <div class="settings-brand-card">
              <strong>长风贴</strong>
              <span>国考标准 25 格 · 1:1 矢量申论字帖</span>
            </div>

            <a
              href="https://xhslink.com/o/7Z7XhlXDZ28"
              target="_blank"
              rel="noopener noreferrer"
              class="xhs-feedback-link"
              @click="desktopSettingsOpen = false"
            >
              <span class="xhs-logo-badge" aria-hidden="true">小红书</span>
              <span class="xhs-feedback-text">意见反馈 · 联系作者</span>
              <ArrowUpRight :size="14" class="xhs-feedback-arrow" />
            </a>
          </div>
        </transition>

        <!-- 左侧统一二级面板：字体 / 描红 / 导出 均在左侧展开 -->
        <transition name="pop-left">
          <div v-if="started && activeLeftTool" class="left-subpanel" @click.stop>
            <!-- 1. 字体 -->
            <template v-if="activeLeftTool === 'font'">
              <div class="subpanel-head">
                <div class="subpanel-title-wrap">
                  <span>选择字体</span>
                  <span v-if="fontLoading" class="subpanel-loading">
                    {{
                      fontLoadStage === 'parsing'
                        ? '解析字形…'
                        : fontProgress > 0 && fontProgress < 100
                          ? `加载 ${fontProgress}%`
                          : '加载中…'
                    }}
                  </span>
                </div>
                <div class="subpanel-head-actions">
                  <button
                    v-if="hiddenBuiltInFonts.length > 0"
                    type="button"
                    class="mini-link-btn"
                    @click="restoreDefaultFonts"
                  >
                    恢复默认
                  </button>
                  <button
                    type="button"
                    class="subpanel-close"
                    aria-label="收起面板"
                    @click="closeLeftSubpanel"
                  >
                    <X :size="14" />
                  </button>
                </div>
              </div>
              <div class="font-list">
                <div
                  v-for="f in allFonts"
                  :key="f.id"
                  class="font-row"
                  :class="{
                    'is-deletable': allFonts.length > 1,
                    'is-revealed': revealedFontId === f.id,
                    'is-dragging-card': draggingFontId === f.id,
                  }"
                  draggable="true"
                  @dragstart="handleFontDragStart($event, f.id)"
                  @dragover.prevent
                  @dragenter.prevent="handleFontDragEnter(f.id)"
                  @drop.prevent
                  @dragend="handleFontDragEnd"
                  @mouseleave="revealedFontId = null"
                  @touchstart.passive="handleRowTouchStart"
                  @touchend.passive="
                    handleRowTouchEnd(
                      $event,
                      () => {
                        if (allFonts.length > 1) revealedFontId = f.id
                      },
                      () => {
                        if (revealedFontId === f.id) revealedFontId = null
                      },
                    )
                  "
                >
                  <button
                    v-if="allFonts.length > 1"
                    type="button"
                    class="font-del-under"
                    aria-label="删除字体"
                    @click.stop="confirmDeleteFont(f)"
                  >
                    <Trash2 :size="15" />
                  </button>

                  <button
                    type="button"
                    class="font-option"
                    :class="{ 'is-selected': currentFont === f.id }"
                    @click="revealedFontId === f.id ? (revealedFontId = null) : chooseFont(f.id)"
                  >
                    <div class="font-option-body">
                      <div class="font-option-main">
                        <span
                          class="font-name"
                          :style="{ fontFamily: `'font-${f.id}', 'STKaiti', serif` }"
                        >
                          {{ f.name }}
                        </span>
                        <span class="font-tag">{{ f.tag }}</span>
                      </div>
                      <span class="font-desc">{{ f.desc }}</span>
                    </div>

                    <div
                      class="font-tail"
                      @mouseenter="allFonts.length > 1 && (revealedFontId = f.id)"
                    />
                  </button>
                </div>
              </div>

              <p v-if="fontUploadError" class="status-warn">{{ fontUploadError }}</p>

              <label class="upload-font-btn" :class="{ 'is-busy': fontUploading }">
                <Upload :size="14" />
                <span>{{ fontUploading ? '正在解析字体…' : '上传本地 TTF 字体' }}</span>
                <input
                  type="file"
                  accept=".ttf,.otf"
                  hidden
                  :disabled="fontUploading"
                  @change="handleFontFileUpload"
                />
              </label>

              <details class="font-upload-guide">
                <summary>手机微信里的字体怎么上传？</summary>
                <div class="font-guide-body">
                  <p>
                    <strong>iOS（苹果）：</strong>在微信打开字体文件 → 右上角「…」→「用其他应用打开」→「存储到“文件”」→ 回到本页点上方上传即可。
                  </p>
                  <p>
                    <strong>Android（安卓）：</strong>在微信打开字体文件 → 右上角「…」→「保存到手机」→ 回到本页点上方上传，在「最近文件」或 <code>Download/WeiXin</code> 中选中即可。
                  </p>
                </div>
              </details>
            </template>

            <!-- 2. 描红 -->
            <template v-else-if="activeLeftTool === 'ink'">
              <div class="subpanel-head">
                <div class="subpanel-title-wrap">
                  <span>描红深浅</span>
                  <span class="cell-badge">{{ ink }}%</span>
                </div>
                <button
                  type="button"
                  class="subpanel-close"
                  aria-label="收起面板"
                  @click="closeLeftSubpanel"
                >
                  <X :size="14" />
                </button>
              </div>

              <div class="ink-control">
                <input
                  v-model.number="ink"
                  type="range"
                  min="15"
                  max="85"
                  step="1"
                  class="ink-slider"
                  aria-label="描红深浅"
                />
                <div class="ink-scale">
                  <span>极浅</span>
                  <span>标准</span>
                  <span>偏深</span>
                </div>
              </div>

              <div class="preset-row">
                <button
                  v-for="preset in [
                    { label: '极浅 22%', value: 22 },
                    { label: '标准 32%', value: 32 },
                    { label: '偏深 50%', value: 50 },
                  ]"
                  :key="preset.value"
                  type="button"
                  class="preset-btn"
                  :class="{ 'is-active': ink === preset.value }"
                  @click="ink = preset.value"
                >
                  {{ preset.label }}
                </button>
              </div>

              <div class="subpanel-divider" />

              <div class="grid-theme-block">
                <span class="subpanel-label">格线颜色</span>
                <div class="theme-row">
                  <button
                    v-for="t in (['red', 'mono'] as GridTheme[])"
                    :key="t"
                    type="button"
                    class="theme-btn"
                    :class="{ 'is-active': gridTheme === t }"
                    @click="gridTheme = t"
                  >
                    <span class="theme-dot" :style="{ background: GRID_THEMES[t].color }" />
                    <span>{{ GRID_THEMES[t].name }}</span>
                  </button>
                </div>
                <p class="subpanel-note">
                  黑白打印机推荐选择「黑白」，避免格线发虚。
                </p>
              </div>

              <button
                type="button"
                class="lock-default-btn"
                :class="{ 'is-locked': isCurrentInkLocked }"
                :title="isCurrentInkLocked ? '已锁定为默认，点击取消' : '将当前描红浓度与格线设为默认'"
                @click="toggleLockInkDefault"
              >
                <Lock v-if="isCurrentInkLocked" :size="13" :stroke-width="2" />
                <Unlock v-else :size="13" :stroke-width="1.9" />
                <span>{{ isCurrentInkLocked ? '已固定为默认' : '固定为默认设置' }}</span>
              </button>
            </template>

            <!-- 3. 导出 -->
            <template v-else>
              <div class="subpanel-head">
                <div class="subpanel-title-wrap">
                  <span>导出与打印</span>
                </div>
                <button
                  type="button"
                  class="subpanel-close"
                  aria-label="收起面板"
                  @click="closeLeftSubpanel"
                >
                  <X :size="14" />
                </button>
              </div>

              <div class="spec-card">
                <div class="spec-row">
                  <span>纸张规格</span>
                  <strong>A4 纵向（210×297 mm）</strong>
                </div>
                <div class="spec-row">
                  <span>答题卡阵列</span>
                  <strong>25×24 格（600格/页）</strong>
                </div>
                <div class="spec-row">
                  <span>字体与描红</span>
                  <strong>{{ currentFontName }} · {{ ink }}%</strong>
                </div>
                <div class="spec-row">
                  <span>格线风格</span>
                  <strong>{{ activeGridTheme.name }}</strong>
                </div>
                <div class="spec-row">
                  <span>导出页数</span>
                  <strong>共 {{ totalPages }} 页</strong>
                </div>
              </div>

              <!-- 微信内置浏览器导出受限贴心提示 -->
              <div v-if="isWeChatBrowser" class="wechat-export-tip" role="alert">
                <strong>微信内暂不支持直接导出文件</strong>
                <p>请点击右上角 <strong>「…」</strong> → 选择 <strong>「在默认浏览器中打开」</strong> 后再下载 PDF 或 PNG。</p>
              </div>

              <div class="export-actions">
                <button
                  type="button"
                  class="primary-btn"
                  :disabled="exporting || exportingPng"
                  @click="downloadPdf"
                >
                  <Download :size="16" />
                  <span>{{ exporting ? '正在生成矢量 PDF…' : '下载 1:1 矢量 PDF' }}</span>
                </button>
                <button
                  type="button"
                  class="secondary-btn"
                  :disabled="exporting || exportingPng"
                  @click="printPdf"
                >
                  <Printer :size="16" />
                  <span>打开预览并打印</span>
                </button>
                <button
                  type="button"
                  class="secondary-btn"
                  :disabled="exporting || exportingPng"
                  @click="downloadPng"
                >
                  <ImagePlus :size="16" />
                  <span>
                    {{
                      exportingPng
                        ? isMobileDevice
                          ? '正在生成高清 PNG…'
                          : '正在打包高清 PNG…'
                        : totalPages > 1
                          ? isMobileDevice
                            ? `导出高清 PNG（${totalPages}张）`
                            : `导出高清 PNG 压缩包（${totalPages}页）`
                          : '导出高清 PNG'
                    }}
                  </span>
                </button>
              </div>

              <!-- 手机端文件就绪卡片：若 iOS Safari 异步生成后拦截自动分享，轻点此按钮 0ms 同步拉起原生文件分享（直发微信/存文件/存相册） -->
              <div v-if="readyShareFile" class="ready-share-card" role="status">
                <div class="ready-share-info">
                  <strong>{{ readyShareFile.label }} 已生成</strong>
                  <span>{{ readyShareFile.sizeText }} · {{ readyShareFile.hint }}</span>
                </div>
                <button
                  type="button"
                  class="primary-btn ready-share-btn"
                  @click="shareReadyFileNow"
                >
                  发送 / 保存
                </button>
              </div>

              <p v-if="exportError" class="status-warn">{{ exportError }}</p>
              <div class="print-callout" role="note">
                <p class="print-callout-line">
                  打印时请选 <strong>A4 纸张</strong>
                </p>
                <p class="print-callout-line">
                  缩放务必选 <strong>「实际大小 / 100%」</strong>
                </p>
                <p class="print-callout-sub">10 个连续方格实测宽 76 mm</p>
              </div>
            </template>
          </div>
        </transition>
      </div>
    </aside>

    <!-- 中间：A4 申论纸张区域（纸内滚轮缩放，纸外空白区滚轮翻页，电脑端点击纸张上方空白区可回到开屏） -->
    <section
      ref="stageRef"
      class="paper-stage"
      @click="handleStageClick"
      @wheel.prevent="handleStageWheel"
    >
      <!-- 纸面顶部字体加载进度浮层（下载 + 解析两阶段提示，不遮挡操作） -->
      <transition name="font-toast">
        <div v-if="started && fontLoading" class="font-loading-capsule" role="status" aria-live="polite">
          <div class="font-loading-row">
            <Loader2 class="font-loading-spin" :size="14" :stroke-width="2.2" />
            <span class="font-loading-text">{{ fontLoadingLabel }}</span>
          </div>
          <div class="font-loading-track">
            <div
              class="font-loading-fill"
              :class="{ 'is-indeterminate': fontLoadStage === 'parsing' || fontProgress === 0 }"
              :style="
                fontLoadStage === 'parsing' || fontProgress === 0
                  ? undefined
                  : { width: `${fontProgress}%` }
              "
            />
          </div>
        </div>
      </transition>

      <div
        ref="stackRef"
        class="paper-stack"
        :class="{ 'is-resetting-zoom': isResettingZoom }"
        :style="paperTransformStyle"
      >
        <!-- 纸张左侧外缘竖长条：上方 4/5 上一页，底部 1/5 红色删除 -->
        <div
          v-if="hasPrevPage || canDeleteCurrent"
          class="edge-strip edge-left"
          :class="{
            'is-left-prev-del': hasPrevPage && canDeleteCurrent,
            'is-left-prev-only': hasPrevPage && !canDeleteCurrent,
            'is-left-del-only': !hasPrevPage && canDeleteCurrent,
            'is-hidden': drawDir !== 'none',
          }"
          @click.stop
        >
          <button
            v-if="hasPrevPage"
            type="button"
            class="edge-hit edge-left-top edge-turn"
            aria-label="上一页"
            @click.stop="goPrevPage(false)"
          >
            <ChevronLeft class="edge-symbol" :size="20" :stroke-width="2" />
          </button>
          <div v-else class="edge-left-empty" />

          <button
            v-if="canDeleteCurrent"
            type="button"
            class="edge-hit edge-left-del"
            aria-label="删除当前页"
            @click.stop="confirmRemoveCurrentPage"
          >
            <Trash2 class="edge-symbol" :size="18" :stroke-width="2" />
          </button>
        </div>

        <!-- 底层旧纸（抽纸期间同步向反方向微动避让，模拟人手换页） -->
        <div
          v-if="underDoc"
          :key="'under-' + drawAnimKey"
          class="paper-sheet is-under"
          :class="{
            'is-under-shift-left': drawDir === 'right',
            'is-under-shift-right': drawDir === 'left',
            'is-fast-draw': fastDraw,
          }"
        >
          <svg
            class="paper-svg"
            :viewBox="`0 0 ${SHENLUN.pageW} ${SHENLUN.pageH}`"
            xmlns="http://www.w3.org/2000/svg"
          >
            <rect :width="SHENLUN.pageW" :height="SHENLUN.pageH" fill="#ffffff" />
            <path :d="underDoc.innerPath" fill="none" :stroke="activeGridTheme.color" :stroke-opacity="activeGridTheme.innerOpacity" :stroke-width="GRID_STROKES.inner" />
            <path :d="underDoc.outerPath" fill="none" :stroke="activeGridTheme.color" :stroke-opacity="activeGridTheme.outerOpacity" :stroke-width="GRID_STROKES.outer" />
            <path :d="underDoc.framePath" fill="none" :stroke="activeGridTheme.color" :stroke-opacity="activeGridTheme.frameOpacity" :stroke-width="GRID_STROKES.frame" />
            <g :fill="activeGridTheme.color" :fill-opacity="activeGridTheme.markerOpacity" font-size="2.0" text-anchor="end">
              <text
                v-for="m in underDoc.markers"
                :key="m.label"
                :x="m.x"
                :y="m.y"
                font-family="system-ui, -apple-system, sans-serif"
              >
                {{ m.label }}
              </text>
            </g>
            <g :fill="charFillColor">
              <path
                v-for="(slot, idx) in underDoc.slots"
                :key="idx"
                v-show="shapes.has(slot.ch)"
                :d="shapes.get(slot.ch)"
                :transform="
                  slot.scale && slot.scale !== 1
                    ? `translate(${slot.x} ${slot.y}) scale(${slot.scale})`
                    : `translate(${slot.x} ${slot.y})`
                "
              />
            </g>
            <text
              v-if="totalPages > 1"
              :x="SHENLUN.pageW / 2"
              y="285.5"
              text-anchor="middle"
              :fill="activeGridTheme.color"
              :fill-opacity="activeGridTheme.markerOpacity"
              font-size="3.6"
              letter-spacing="0.4"
              font-family="'STKaiti', 'Songti SC', serif"
            >
              — {{ underPageNum }} / {{ totalPages }} —
            </text>
          </svg>
        </div>

        <!-- 被删除纸张的飞出退场层 -->
        <div
          v-if="deletingDoc"
          :key="'del-' + deleteAnimKey"
          class="paper-sheet is-deleting-sheet"
        >
          <svg
            class="paper-svg"
            :viewBox="`0 0 ${SHENLUN.pageW} ${SHENLUN.pageH}`"
            xmlns="http://www.w3.org/2000/svg"
          >
            <rect :width="SHENLUN.pageW" :height="SHENLUN.pageH" fill="#ffffff" />
            <path :d="deletingDoc.innerPath" fill="none" :stroke="activeGridTheme.color" :stroke-opacity="activeGridTheme.innerOpacity" :stroke-width="GRID_STROKES.inner" />
            <path :d="deletingDoc.outerPath" fill="none" :stroke="activeGridTheme.color" :stroke-opacity="activeGridTheme.outerOpacity" :stroke-width="GRID_STROKES.outer" />
            <path :d="deletingDoc.framePath" fill="none" :stroke="activeGridTheme.color" :stroke-opacity="activeGridTheme.frameOpacity" :stroke-width="GRID_STROKES.frame" />
            <g :fill="activeGridTheme.color" :fill-opacity="activeGridTheme.markerOpacity" font-size="2.0" text-anchor="end">
              <text
                v-for="m in deletingDoc.markers"
                :key="m.label"
                :x="m.x"
                :y="m.y"
                font-family="system-ui, -apple-system, sans-serif"
              >
                {{ m.label }}
              </text>
            </g>
            <g :fill="charFillColor">
              <path
                v-for="(slot, idx) in deletingDoc.slots"
                :key="idx"
                v-show="shapes.has(slot.ch)"
                :d="shapes.get(slot.ch)"
                :transform="
                  slot.scale && slot.scale !== 1
                    ? `translate(${slot.x} ${slot.y}) scale(${slot.scale})`
                    : `translate(${slot.x} ${slot.y})`
                "
              />
            </g>
            <text
              :x="SHENLUN.pageW / 2"
              y="285.5"
              text-anchor="middle"
              :fill="activeGridTheme.color"
              :fill-opacity="activeGridTheme.markerOpacity"
              font-size="3.6"
              letter-spacing="0.4"
              font-family="'STKaiti', 'Songti SC', serif"
            >
              — {{ deletingPageNum }} / {{ totalPages + 1 }} —
            </text>
          </svg>
        </div>

        <!-- 当前活动纸张 -->
        <div
          :key="drawAnimKey"
          class="paper-sheet is-active-sheet"
          :class="{
            'is-content-focus': started,
            'is-zoomed': zoom > 1.001,
            'is-dragging': isDragging,
            'is-draw-right': drawDir === 'right',
            'is-draw-left': drawDir === 'left',
            'is-fast-draw': fastDraw,
          }"
          role="button"
          tabindex="0"
          aria-label="点击纸张编辑申论内容"
          @mousedown="handlePaperMouseDown"
          @touchstart="handlePaperTouchStart"
          @touchmove="handlePaperTouchMove"
          @touchend="handlePaperTouchEnd"
          @click="handlePaperClick"
          @wheel.prevent.stop="handlePaperWheel"
          @keydown.enter.prevent="handlePaperClick"
          @keydown.space.prevent="handlePaperClick"
        >
          <svg
            class="paper-svg"
            :viewBox="`0 0 ${SHENLUN.pageW} ${SHENLUN.pageH}`"
            xmlns="http://www.w3.org/2000/svg"
          >
            <rect :width="SHENLUN.pageW" :height="SHENLUN.pageH" fill="#ffffff" />

            <!-- 格内垂直分隔线 -->
            <path
              :d="doc.innerPath"
              fill="none"
              :stroke="activeGridTheme.color"
              :stroke-opacity="activeGridTheme.innerOpacity"
              :stroke-width="GRID_STROKES.inner"
            />

            <!-- 每行外框 -->
            <path
              :d="doc.outerPath"
              fill="none"
              :stroke="activeGridTheme.color"
              :stroke-opacity="activeGridTheme.outerOpacity"
              :stroke-width="GRID_STROKES.outer"
            />

            <!-- 整版加粗外框 -->
            <path
              :d="doc.framePath"
              fill="none"
              :stroke="activeGridTheme.color"
              :stroke-opacity="activeGridTheme.frameOpacity"
              :stroke-width="GRID_STROKES.frame"
            />

            <!-- 100字..600字 或 700字..1200字 刻度标尺 -->
            <g :fill="activeGridTheme.color" :fill-opacity="activeGridTheme.markerOpacity" font-size="2.0" text-anchor="end">
              <text
                v-for="m in doc.markers"
                :key="m.label"
                :x="m.x"
                :y="m.y"
                font-family="system-ui, -apple-system, sans-serif"
              >
                {{ m.label }}
              </text>
            </g>

            <!-- 全描红矢量字形 -->
            <g :fill="charFillColor">
              <path
                v-for="(slot, idx) in doc.slots"
                :key="idx"
                v-show="shapes.has(slot.ch)"
                :d="shapes.get(slot.ch)"
                :transform="
                  slot.scale && slot.scale !== 1
                    ? `translate(${slot.x} ${slot.y}) scale(${slot.scale})`
                    : `translate(${slot.x} ${slot.y})`
                "
              />
            </g>

            <!-- 纸张右上角极简关键词（样式 A：仅首篇首显示，不占正文格，三端 1:1 同步） -->
            <text
              v-if="currentSheet.headerKeywordsLabel"
              :x="SHENLUN.x0 + SHENLUN.cols * SHENLUN.cell"
              y="23.2"
              text-anchor="end"
              :fill="activeGridTheme.color"
              :fill-opacity="activeGridTheme.markerOpacity"
              font-size="4.0"
              letter-spacing="0.25"
              font-family="'font-maoken', 'STKaiti', 'Songti SC', serif"
            >
              {{ currentSheet.headerKeywordsLabel }}
            </text>

            <!-- 纸张左下角可选出处/署名槽位（仅带署名字段的合作素材显示） -->
            <text
              v-if="currentSheet.creditLabel"
              :x="SHENLUN.x0"
              y="285.5"
              text-anchor="start"
              :fill="activeGridTheme.color"
              :fill-opacity="activeGridTheme.markerOpacity"
              font-size="3.4"
              letter-spacing="0.2"
              font-family="'font-maoken', 'STKaiti', 'Songti SC', serif"
            >
              {{ currentSheet.creditLabel }}
            </text>

            <!-- 纸内底栏试卷式页码（多页时显现，预览与导出 PDF/PNG 同源同步） -->
            <text
              v-if="totalPages > 1"
              :x="SHENLUN.pageW / 2"
              y="285.5"
              text-anchor="middle"
              :fill="activeGridTheme.color"
              :fill-opacity="activeGridTheme.markerOpacity"
              font-size="3.6"
              letter-spacing="0.4"
              font-family="'STKaiti', 'Songti SC', serif"
            >
              — {{ currentIndex + 1 }} / {{ totalPages }} —
            </text>
          </svg>
        </div>

        <!-- 纸张右侧外缘竖长条：上下对齐 A4 长边，无边框渐变呼吸区 -->
        <div
          class="edge-strip edge-right"
          :class="{
            'is-add-strip': isLastPage && canContinueEssay,
            'is-add-blue-only': isLastPage && !canContinueEssay,
            'is-first-hint': started && !hasUsedEdge && isLastPage,
            'is-hidden': drawDir !== 'none',
          }"
          @click.stop
        >
          <template v-if="isLastPage">
            <button
              type="button"
              class="edge-hit edge-add-top"
              aria-label="添加小题练字页"
              @click.stop="addPage('independent')"
            >
              <Plus class="edge-symbol" :size="20" :stroke-width="2.2" />
            </button>
            <button
              v-if="canContinueEssay"
              type="button"
              class="edge-hit edge-add-bottom"
              aria-label="添加大作文续页"
              @click.stop="addPage('essay')"
            >
              <span class="edge-xu">续</span>
            </button>
          </template>
          <button
            v-else
            type="button"
            class="edge-hit edge-turn"
            aria-label="下一页"
            @click.stop="goNextPage(false)"
          >
            <ChevronRight class="edge-symbol" :size="20" :stroke-width="2" />
          </button>
        </div>
      </div>
    </section>

    <!-- 右侧：常驻申论内容与拾萃素材页（外伸书签切换） -->
    <aside
      class="right-panel"
      :class="{ 'is-resizing': isResizingMobileSheet }"
      :style="{ '--mobile-sheet-h': `${mobileSheetHeightPct}%` }"
      :aria-hidden="!started"
      @mousedown="handleRightPanelInteract"
    >
      <div class="panel-body" data-tour="desktop-content">
        <!-- 移动端顶部可上下拖动高度把手 -->
        <div
          class="mobile-sheet-handle"
          role="separator"
          aria-label="上下拖动调整文稿区高度"
          @touchstart.passive="handleSheetDragStart"
          @touchmove.prevent="handleSheetDragMove"
          @touchend.passive="handleSheetDragEnd"
        >
          <span class="mobile-sheet-bar" />
        </div>

        <!-- 左侧外伸书签区：文稿 / 草稿 / 拾萃 / 时评 -->
        <div class="right-tabs" role="tablist" aria-label="右侧功能书签">
          <button
            type="button"
            role="tab"
            :aria-selected="activeRightTab === 'content'"
            class="right-tab"
            :class="{ 'is-active': activeRightTab === 'content' }"
            @click="activeRightTab = 'content'"
          >
            <span>文稿</span>
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="activeRightTab === 'drafts'"
            class="right-tab"
            :class="{ 'is-active': activeRightTab === 'drafts' }"
            @click="activeRightTab = 'drafts'"
          >
            <span>草稿</span>
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="activeRightTab === 'library'"
            class="right-tab"
            :class="{ 'is-active': activeRightTab === 'library' }"
            @click="activeRightTab = 'library'"
          >
            <span>拾萃</span>
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="activeRightTab === 'portals'"
            class="right-tab"
            :class="{ 'is-active': activeRightTab === 'portals' }"
            @click="activeRightTab = 'portals'"
          >
            <span>时评</span>
          </button>
          <button
            type="button"
            class="mobile-sheet-close"
            aria-label="收起面板"
            @click="mobileRightOpen = false"
          >
            <X :size="16" />
          </button>
        </div>

        <!-- 书签 1：文稿 -->
        <template v-if="activeRightTab === 'content'">
          <header class="panel-head">
            <div class="head-meta">
              <span v-if="totalPages > 1" class="page-tag">
                第{{ currentIndex + 1 }}页
              </span>
              <p class="panel-hint">{{ currentPageLabel }}</p>
            </div>
            <div class="head-right">
              <span class="cell-badge">
                <template v-if="currentSheet.articlePageCount === 1">
                  {{ currentSheet.articleTotalUsedCells }} / {{ SHENLUN.capacity }} 格
                </template>
                <template v-else>
                  共 {{ currentSheet.articleTotalUsedCells }} 格
                </template>
              </span>
              <button
                v-if="canDeleteCurrent"
                type="button"
                class="icon-del-btn"
                title="删除当前页"
                @click="confirmRemoveCurrentPage"
              >
                <Trash2 :size="14" />
              </button>
            </div>
          </header>

          <div class="meta-fields">
            <div class="meta-field-row">
              <input
                v-model="currentTitle"
                type="text"
                class="meta-input is-title-input"
                maxlength="60"
                placeholder="文章标题（选填，纸面首行自动居中）"
              />
              <div v-if="currentTitle" class="meta-field-actions">
                <button
                  type="button"
                  class="meta-icon-btn"
                  title="退回正文首行"
                  aria-label="将标题退回正文首行"
                  @click="demoteTitleToBody"
                >
                  <CornerDownLeft :size="12" />
                </button>
                <button
                  type="button"
                  class="meta-icon-btn"
                  title="清空标题"
                  aria-label="清空标题"
                  @click="currentTitle = ''"
                >
                  <X :size="12" />
                </button>
              </div>
            </div>

            <div class="meta-field-row">
              <input
                v-model="currentKeywords"
                type="text"
                class="meta-input"
                maxlength="120"
                placeholder="右上角关键词（选填，如：县域经济 · 文旅融合）"
              />
              <div v-if="currentKeywords" class="meta-field-actions">
                <button
                  type="button"
                  class="meta-icon-btn"
                  title="清空关键词"
                  aria-label="清空关键词"
                  @click="currentKeywords = ''"
                >
                  <X :size="12" />
                </button>
              </div>
            </div>
          </div>

          <textarea
            ref="textareaRef"
            v-model="currentText"
            class="content-input"
            placeholder="落笔成章，在此粘贴或键入你的申论范文、时评金句与规范表述。&#10;&#10;国考标准二十五格，一页六百字，超出自动顺延续页。"
            spellcheck="false"
            @mousedown="handleTextareaMouseDown"
            @keydown.enter="handleTextareaEnter"
            @focus="syncMobilePaperFocus"
            @click="syncMobilePaperFocus"
            @keyup="syncMobilePaperFocus"
            @input="trackStartEdit('input'); syncMobilePaperFocus()"
            @paste="handlePaste"
          />

          <p v-if="titleHint" class="status-warn">{{ titleHint }}</p>
          <p v-else-if="missingChars.length" class="status-warn">
            以下字符暂缺字形，已在格内留空：{{ missingChars.join(' ') }}
          </p>
          <p v-else-if="fontError" class="status-warn">{{ fontError }}</p>

          <div class="content-actions">
            <button
              type="button"
              class="chip-btn"
              :disabled="!currentText.trim()"
              title="将当前光标所在行设为文章标题（纸面首行自动居中）"
              @click="centerCurrentTitleLine"
            >
              <AlignCenter :size="14" />
              <span>设为标题</span>
            </button>
            <button
              type="button"
              class="chip-btn"
              :disabled="!currentText.trim()"
              title="清理异常符号与空行，自动段首空两格（保留居中标题）"
              @click="indentParagraphs"
            >
              <IndentIncrease :size="14" />
              <span>自动排版</span>
            </button>
            <button
              type="button"
              class="chip-btn"
              :class="{ 'is-saved': draftSavedFeedback }"
              :disabled="!hasAnyTextToSave"
              @click="saveCurrentToDrafts"
            >
              <Check v-if="draftSavedFeedback" :size="14" />
              <BookmarkPlus v-else :size="14" />
              <span>{{ draftSavedFeedback ? '已存入草稿' : '存入草稿' }}</span>
            </button>
            <button
              type="button"
              class="chip-btn is-muted"
              :disabled="!currentText.length && !currentTitle.length && !currentKeywords.length"
              @click="clearText"
            >
              <Eraser :size="14" />
              <span>清空</span>
            </button>
          </div>
        </template>

        <!-- 书签 2：草稿（用户主动保存的字帖草稿库，支持载入与滑动/悬停删除） -->
        <template v-else-if="activeRightTab === 'drafts'">
          <header class="panel-head">
            <div class="head-meta">
              <p class="panel-hint">本地保存的字帖草稿，点击即可载入</p>
            </div>
            <span v-if="savedDrafts.length" class="cell-badge">共 {{ savedDrafts.length }} 份</span>
          </header>

          <div v-if="savedDrafts.length === 0" class="draft-empty">
            <BookmarkPlus :size="26" :stroke-width="1.5" class="draft-empty-icon" />
            <p class="draft-empty-title">暂无已存草稿</p>
            <p class="draft-empty-sub">在「文稿」页底部点击「存入草稿」，即可随时保存字帖进度</p>
          </div>

          <div v-else class="draft-list">
            <div
              v-for="item in savedDrafts"
              :key="item.id"
              class="draft-row"
              :class="{ 'is-revealed': revealedDraftId === item.id }"
              @mouseleave="revealedDraftId = null"
              @touchstart.passive="handleRowTouchStart"
              @touchend.passive="
                handleRowTouchEnd(
                  $event,
                  () => {
                    revealedDraftId = item.id
                  },
                  () => {
                    if (revealedDraftId === item.id) revealedDraftId = null
                  },
                )
              "
            >
              <button
                type="button"
                class="draft-del-under"
                aria-label="删除草稿"
                @click.stop="confirmDeleteDraft(item)"
              >
                <Trash2 :size="16" />
              </button>

              <article class="draft-card" @click="loadSavedDraftItem(item)">
                <div class="draft-card-main">
                  <div class="draft-top">
                    <span class="draft-title">{{ item.title }}</span>
                    <span class="draft-time">{{ formatDraftTime(item.savedAt) }}</span>
                  </div>
                  <p class="draft-preview">{{ item.preview }}</p>
                  <div class="draft-foot">
                    <span class="draft-meta">{{ item.pageCount }} 页 · {{ item.charCount }} 字</span>
                    <button
                      type="button"
                      class="mat-btn is-primary"
                      @click.stop="loadSavedDraftItem(item)"
                    >
                      载入字帖
                    </button>
                  </div>
                </div>
                <div
                  class="draft-tail"
                  @mouseenter="revealedDraftId = item.id"
                />
              </article>
            </div>
          </div>
        </template>

        <!-- 书签 3：拾萃（搜索 + 随练 + 手风琴全文预览 + 收藏/已练标记） -->
        <template v-else-if="activeRightTab === 'library'">
          <div class="library-toolbar">
            <div class="library-search-box">
              <Search :size="14" class="library-search-icon" />
              <input
                v-model="materialSearch"
                type="text"
                class="library-search-input"
                placeholder="搜主题、关键词或金句…"
              />
              <button
                v-if="materialSearch"
                type="button"
                class="library-search-clear"
                aria-label="清空搜索"
                @click="materialSearch = ''"
              >
                <X :size="13" />
              </button>
            </div>
            <button
              type="button"
              class="library-random-btn"
              title="随机抽取一篇展开预览"
              @click="pickRandomMaterial"
            >
              <Shuffle :size="13" />
              <span>随练</span>
            </button>
          </div>

          <div class="material-cats">
            <button
              v-for="cat in libraryCategories"
              :key="cat"
              type="button"
              class="cat-chip"
              :class="{ 'is-active': selectedCategory === cat, 'is-daily-chip': cat === '每日' }"
              @click="selectedCategory = cat"
            >
              <span>{{ cat }}</span>
              <span v-if="cat === '每日' && dailyMaterials.length" class="cat-count">
                {{ dailyMaterials.length }}
              </span>
              <span v-else-if="cat === '收藏' && favoriteMaterialIds.length" class="cat-count">
                {{ favoriteMaterialIds.length }}
              </span>
            </button>
          </div>

          <div v-if="filteredMaterials.length === 0" class="draft-empty">
            <Search v-if="materialSearch" :size="24" :stroke-width="1.5" class="draft-empty-icon" />
            <Star v-else :size="24" :stroke-width="1.5" class="draft-empty-icon" />
            <p class="draft-empty-title">
              {{ selectedCategory === '收藏' ? '暂无收藏素材' : '未找到匹配素材' }}
            </p>
            <p class="draft-empty-sub">
              {{
                selectedCategory === '收藏'
                  ? '点击任意素材右上角的星标即可收藏，方便反复临摹'
                  : '换个关键词试试，或点右上角「随练」抽一篇'
              }}
            </p>
          </div>

          <div v-else class="material-list">
            <article
              v-for="item in filteredMaterials"
              :key="item.id"
              :data-material-id="item.id"
              class="material-card"
              :class="{
                'is-expanded': expandedMaterialId === item.id,
                'is-daily': item.isDaily,
                'is-today-daily': item.isDaily && item.date === latestDailyDate,
              }"
            >
              <div class="material-head-hit" @click="toggleExpandMaterial(item.id)">
                <div class="material-top">
                  <span class="material-title">{{ item.title }}</span>
                  <div class="material-top-right">
                    <span
                      v-if="practicedMaterialIds.includes(item.id)"
                      class="material-practiced"
                    >
                      已练
                    </span>
                    <button
                      type="button"
                      class="material-star-btn"
                      :class="{ 'is-fav': favoriteMaterialIds.includes(item.id) }"
                      :aria-label="favoriteMaterialIds.includes(item.id) ? '取消收藏' : '收藏素材'"
                      @click.stop="toggleFavoriteMaterial(item.id)"
                    >
                      <Star
                        :size="14"
                        :fill="favoriteMaterialIds.includes(item.id) ? 'currentColor' : 'none'"
                      />
                    </button>
                  </div>
                </div>

                <div class="material-subline">
                  <span
                    class="material-tag"
                    :class="{ 'is-daily-tag': item.isDaily }"
                  >
                    <template v-if="item.isDaily && item.date">
                      {{ formatShortMaterialDate(item.date) }} · {{ item.date === latestDailyDate ? '今日更新' : '每日拾萃' }}
                    </template>
                    <template v-else>{{ item.tag }}</template>
                  </span>
                  <span class="material-words">{{ item.wordHint }}</span>
                  <span v-if="expandedMaterialId !== item.id" class="material-snippet">
                    {{ item.content.replace(/[\s\u3000]+/g, '') }}
                  </span>
                </div>
              </div>

              <div v-if="expandedMaterialId === item.id" class="material-expanded-body">
                <div v-if="item.keywords?.length" class="material-kw-row">
                  <span class="material-kw-label">关键词</span>
                  <span class="material-kw-text">{{ item.keywords.join(' · ') }}</span>
                </div>
                <div class="material-fulltext">{{ item.content }}</div>
                <div v-if="item.isDaily && item.sourceName" class="material-source-row">
                  <span>来源：{{ item.sourceName }}</span>
                  <span v-if="item.date">· {{ item.date }}</span>
                  <a
                    v-if="item.sourceUrl"
                    :href="item.sourceUrl"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="material-source-link"
                    @click.stop
                  >
                    原文
                    <ArrowUpRight :size="11" />
                  </a>
                </div>
                <div class="material-btns is-tri">
                  <button
                    type="button"
                    class="mat-btn"
                    @click="applyMaterial(item, 'replace')"
                  >
                    覆盖本页
                  </button>
                  <button
                    type="button"
                    class="mat-btn"
                    @click="applyMaterial(item, 'append')"
                  >
                    续接文末
                  </button>
                  <button
                    type="button"
                    class="mat-btn is-primary"
                    @click="applyMaterial(item, 'new')"
                  >
                    新开一页
                  </button>
                </div>
              </div>
            </article>
          </div>
        </template>

        <!-- 书签 3：时政（各大权威时政材料网站直达入口，支持自添/改Logo/左滑删） -->
        <template v-else>
          <header class="panel-head">
            <div class="head-meta">
              <p class="panel-hint">点击 Logo 可修改，移至末尾可删除</p>
            </div>
            <button
              v-if="portals.length === 0"
              type="button"
              class="chip-btn"
              @click="restoreDefaultPortals"
            >
              恢复默认
            </button>
          </header>

          <div class="portal-list">
            <div
              v-for="site in portals"
              :key="site.id"
              class="portal-entry"
              :class="{ 'is-dragging-card': draggingPortalId === site.id }"
              draggable="true"
              @dragstart="handlePortalDragStart($event, site.id)"
              @dragover.prevent
              @dragenter.prevent="handlePortalDragEnter(site.id)"
              @drop.prevent
              @dragend="handlePortalDragEnd"
            >
              <div
                class="portal-row"
                :class="{ 'is-revealed': revealedPortalId === site.id }"
                @mouseleave="revealedPortalId = null"
                @touchstart.passive="handleRowTouchStart"
                @touchend.passive="
                  handleRowTouchEnd(
                    $event,
                    () => {
                      revealedPortalId = site.id
                    },
                    () => {
                      if (revealedPortalId === site.id) revealedPortalId = null
                    },
                  )
                "
              >
                <!-- 底层红色删除按钮（平时右缘仅露 4px 红色竖条） -->
                <button
                  type="button"
                  class="portal-del-under"
                  aria-label="删除网站入口"
                  @click.stop="confirmDeletePortal(site)"
                >
                  <Trash2 :size="16" />
                </button>

                <!-- 前景卡片（鼠标移至尾部热区或手机左滑时向左滑出露出删除按钮） -->
                <a
                  :href="site.url"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="portal-card"
                  @click="
                    revealedPortalId === site.id &&
                      ($event.preventDefault(), (revealedPortalId = null))
                  "
                >
                  <button
                    type="button"
                    class="portal-logo"
                    :style="
                      site.logoImage
                        ? { background: '#ffffff' }
                        : { background: site.bg, color: site.accent }
                    "
                    title="点击修改 Logo"
                    @click.prevent.stop="
                      editingLogoId = editingLogoId === site.id ? null : site.id
                    "
                  >
                    <img
                      v-if="site.logoImage"
                      :src="site.logoImage"
                      :alt="site.name"
                      draggable="false"
                      class="portal-logo-img"
                    />
                    <span v-else :class="{ 'is-two': site.badgeText.length > 1 }">
                      {{ site.badgeText }}
                    </span>
                  </button>

                  <div class="portal-info">
                    <div class="portal-name-row">
                      <span class="portal-name">{{ site.name }}</span>
                      <span class="portal-tag">{{ site.tag }}</span>
                    </div>
                    <p class="portal-desc">{{ site.desc }}</p>
                  </div>

                  <div
                    class="portal-tail"
                    @mouseenter="revealedPortalId = site.id"
                  >
                    <ArrowUpRight class="portal-arrow" :size="15" />
                  </div>
                </a>
              </div>

              <!-- 行内 Logo 快捷修改条 -->
              <div v-if="editingLogoId === site.id" class="logo-editor" @click.stop>
                <div class="logo-editor-row">
                  <input
                    v-model="site.badgeText"
                    type="text"
                    maxlength="2"
                    class="mini-input"
                    placeholder="印章字"
                  />
                  <div class="color-dots">
                    <button
                      v-for="c in PORTAL_COLORS"
                      :key="c"
                      type="button"
                      class="color-dot"
                      :class="{ 'is-active': !site.logoImage && site.bg === c }"
                      :style="{ background: c }"
                      @click="
                        site.logoImage = undefined;
                        site.bg = c
                      "
                    />
                  </div>
                </div>
                <div class="logo-editor-actions">
                  <label class="upload-logo-btn">
                    <ImagePlus :size="13" />
                    <span>上传图片</span>
                    <input
                      type="file"
                      accept="image/*"
                      hidden
                      @change="handlePortalLogoUpload($event, site.id)"
                    />
                  </label>
                  <button
                    v-if="site.logoImage"
                    type="button"
                    class="mini-link-btn"
                    @click="site.logoImage = undefined"
                  >
                    恢复文字
                  </button>
                  <button
                    type="button"
                    class="mini-link-btn is-done"
                    @click="editingLogoId = null"
                  >
                    完成
                  </button>
                </div>
              </div>
            </div>

            <!-- 底部自定义添加入口 -->
            <div v-if="showAddPortal" class="add-portal-form">
              <div class="add-portal-preview">
                <label
                  class="portal-logo is-editable"
                  :style="
                    newPortalImage
                      ? { background: '#ffffff' }
                      : { background: newPortalColor, color: '#ffffff' }
                  "
                  title="点击上传自定义图片 Logo"
                >
                  <img
                    v-if="newPortalImage"
                    :src="newPortalImage"
                    alt="预览"
                    class="portal-logo-img"
                  />
                  <span v-else :class="{ 'is-two': (newPortalBadge || newPortalName.slice(0, 2) || '站').length > 1 }">
                    {{ newPortalBadge || newPortalName.slice(0, 2) || '站' }}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    hidden
                    @change="handlePortalLogoUpload($event, 'new')"
                  />
                </label>

                <div class="add-portal-fields">
                  <input
                    v-model="newPortalName"
                    type="text"
                    class="portal-field"
                    placeholder="网站名称（如：半月谈 / 粉笔）"
                  />
                  <input
                    v-model="newPortalUrl"
                    type="text"
                    class="portal-field"
                    placeholder="网址（如：https://...）"
                    @keydown.enter.prevent="addCustomPortal"
                  />
                </div>
              </div>

              <div class="logo-editor-row">
                <input
                  v-model="newPortalBadge"
                  type="text"
                  maxlength="2"
                  class="mini-input"
                  placeholder="Logo字"
                />
                <div class="color-dots">
                  <button
                    v-for="c in PORTAL_COLORS"
                    :key="c"
                    type="button"
                    class="color-dot"
                    :class="{ 'is-active': !newPortalImage && newPortalColor === c }"
                    :style="{ background: c }"
                    @click="
                      newPortalImage = undefined;
                      newPortalColor = c
                    "
                  />
                </div>
              </div>

              <div class="add-portal-btns">
                <button
                  type="button"
                  class="mat-btn"
                  @click="showAddPortal = false"
                >
                  取消
                </button>
                <button
                  type="button"
                  class="mat-btn is-primary"
                  :disabled="!newPortalName.trim() || !newPortalUrl.trim()"
                  @click="addCustomPortal"
                >
                  添加入口
                </button>
              </div>
            </div>

            <button
              v-else
              type="button"
              class="add-portal-trigger"
              @click="showAddPortal = true"
            >
              <Plus :size="15" />
              <span>添加常用网站</span>
            </button>
          </div>
        </template>
      </div>
    </aside>

    <!-- 移动端抽屉遮罩（文稿编辑态保持透明清晰，便于上半屏实时预览纸面） -->
    <transition name="fade-backdrop">
      <div
        v-if="started && (activeLeftTool || mobileRightOpen)"
        class="mobile-sheet-backdrop"
        :class="{ 'is-clear': mobileRightOpen && activeRightTab === 'content' }"
        @click="closeAllMobileSheets"
      />
    </transition>

    <!-- 移动端底部功能栏（仅 <= 768px 显示，带丝滑滑动选中胶囊） -->
    <nav v-if="started" class="mobile-dock" aria-label="移动端工具栏">
      <div
        class="mobile-dock-indicator"
        :class="{ 'is-visible': mobileDockActiveIndex >= 0 }"
        :style="{ transform: `translate3d(${mobileDockLastIndex * 100}%, 0, 0)` }"
      />
      <button
        type="button"
        class="mobile-dock-btn"
        :class="{ 'is-active': mobileRightOpen }"
        data-tour="mobile-content"
        @click="toggleMobileRightSheet"
      >
        <FileText :size="18" :stroke-width="1.8" />
        <span>文稿</span>
      </button>
      <button
        v-for="tool in leftTools"
        :key="'m-' + tool.id"
        type="button"
        class="mobile-dock-btn"
        :class="{ 'is-active': activeLeftTool === tool.id }"
        :data-tour="`mobile-${tool.id}`"
        @click="toggleMobileLeftTool(tool.id)"
      >
        <Type v-if="tool.id === 'font'" :size="18" :stroke-width="1.8" />
        <Droplets v-else-if="tool.id === 'ink'" :size="18" :stroke-width="1.8" />
        <Download v-else :size="18" :stroke-width="1.8" />
        <span>{{ tool.label }}</span>
      </button>
    </nav>

    <!-- 删除二次确认弹窗 -->
    <transition name="confirm-pop">
      <div
        v-if="confirmDialog"
        class="confirm-backdrop"
        role="dialog"
        aria-modal="true"
        :aria-label="confirmDialog.title"
        @click.self="closeConfirmDialog"
      >
        <div class="confirm-modal">
          <h3 class="confirm-title">{{ confirmDialog.title }}</h3>
          <p class="confirm-message">{{ confirmDialog.message }}</p>
          <div class="confirm-actions">
            <button
              type="button"
              class="confirm-btn is-cancel"
              @click="closeConfirmDialog"
            >
              取消
            </button>
            <button
              type="button"
              class="confirm-btn is-danger"
              @click="handleConfirmDialogOk"
            >
              {{ confirmDialog.confirmText ?? '确认删除' }}
            </button>
          </div>
        </div>
      </div>
    </transition>

    <!-- 删页撤回轻提示胶囊（6 秒自动淡出） -->
    <transition name="toast-rise">
      <div v-if="undoPageSnapshot" class="undo-toast" role="status">
        <span>已删除第 {{ undoPageSnapshot.pageNum }} 页</span>
        <button type="button" class="undo-toast-btn" @click="undoRemovePage">
          <RotateCcw :size="13" />
          <span>撤回</span>
        </button>
        <button
          type="button"
          class="undo-toast-close"
          aria-label="关闭提示"
          @click="dismissUndoToast"
        >
          <X :size="13" />
        </button>
      </div>
    </transition>
    <!-- 3 步聚光灯新手引导 -->
    <transition name="tour-fade">
      <div
        v-if="tourActive"
        class="tour-layer"
        role="dialog"
        aria-modal="true"
        aria-label="新手引导"
        @click.stop
      >
        <div
          v-if="tourSpotlightStyle"
          class="tour-spotlight"
          :style="tourSpotlightStyle"
        />
        <div v-else class="tour-fallback-mask" />

        <div class="tour-popover" :style="tourPopoverStyle">
          <div class="tour-popover-head">
            <span class="tour-step-badge">{{ tourStep + 1 }} / {{ tourSteps.length }}</span>
            <button
              type="button"
              class="tour-skip-btn"
              @click="finishOnboardingTour"
            >
              跳过
            </button>
          </div>

          <h3 class="tour-title">{{ currentTourMeta.title }}</h3>
          <p class="tour-desc">{{ currentTourMeta.desc }}</p>

          <div class="tour-footer">
            <div class="tour-dots" aria-hidden="true">
              <span
                v-for="(s, idx) in tourSteps"
                :key="s.key"
                class="tour-dot"
                :class="{ 'is-active': idx === tourStep }"
              />
            </div>

            <div class="tour-actions">
              <button
                v-if="tourStep > 0"
                type="button"
                class="tour-btn is-ghost"
                @click="prevTourStep"
              >
                上一步
              </button>
              <button
                type="button"
                class="tour-btn is-primary"
                @click="nextTourStep"
              >
                {{ tourStep === tourSteps.length - 1 ? '开始使用' : '下一步' }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </transition>
  </main>
</template>
