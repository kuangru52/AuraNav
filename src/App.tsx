import { useEffect, useMemo, useRef, useState, useCallback, lazy, Suspense } from 'react'
import { createPortal } from 'react-dom'
import { DndContext, KeyboardSensor, PointerSensor, TouchSensor, closestCenter, pointerWithin, useSensor, useSensors, useDroppable, DragOverlay, type CollisionDetection, type DragStartEvent, type DragMoveEvent, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, arrayMove, rectSortingStrategy, horizontalListSortingStrategy, sortableKeyboardCoordinates } from '@dnd-kit/sortable'

import type { SiteCard, NormalGlassSettings, WallpaperSettings, Credentials, PageLayoutSettings } from './types'
import { compressImage } from './utils/imageUtils'
import { SortableGlassCard } from './components/SortableGlassCard'
import { SortableGroupPill } from './components/SortableGroupPill'
import { SiteModal } from './components/SiteModal'
import { GroupModal } from './components/GroupModal'
import { Header } from './components/Header'
import { LoginModal } from './components/LoginModal'
import { SearchBar } from './components/SearchBar'
import { getOnlineWallpapers } from './utils/wallpaperUtils'

const SettingsPanel = lazy(() => import('./components/SettingsPanel').then((m) => ({ default: m.SettingsPanel })))

const CARDS_STORAGE_KEY = 'liquid-nav-cards'
const GROUPS_STORAGE_KEY = 'liquid-nav-groups'
const WALLPAPER_KEY = 'liquid-nav-wallpaper'
const LOCAL_WALLPAPERS_KEY = 'liquid-nav-local-wallpapers'
const STORED_ICONS_KEY = 'liquid-nav-stored-icons'
const SELECTED_WALLPAPERS_KEY = 'selected-wallpapers'
const MAX_INTERVAL_SECONDS = Math.floor(Number.MAX_SAFE_INTEGER / 1000)
const MAX_TIMEOUT_DELAY = 2_147_483_647
const DEFAULT_FALLBACK_WALLPAPER = 'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=1920&q=80'

// 默认 3 个示例卡片数据与 3 个初始分组
const defaultGroups = ['开发', '娱乐', '阅读']

const defaultCards: SiteCard[] = [
  {
    id: '1',
    title: 'GitHub',
    url: 'https://github.com',
    description: '全球最大的开源代码托管与协同平台',
    icon: 'https://github.githubassets.com/favicons/favicon.svg',
    category: '开发',
    accent: '#7dd3fc',
  },
  {
    id: '2',
    title: '哔哩哔哩 (Bilibili)',
    url: 'https://www.bilibili.com',
    description: '国内知名年轻人弹幕视频分享与学习社区',
    icon: 'https://www.bilibili.com/favicon.ico',
    category: '娱乐',
    accent: '#f472b6',
  },
  {
    id: '3',
    title: '知乎 (Zhihu)',
    url: 'https://www.zhihu.com',
    description: '中文互联网高质量问答与知识创作者平台',
    icon: 'https://static.zhihu.com/heifetz/assets/apple-touch-icon-152.abcdef.png',
    category: '阅读',
    accent: '#60a5fa',
  },
]

const defaultWallpaperSettings: WallpaperSettings = {
  mode: 'bing',
  blur: 0,
  interval: 60,
}

const defaultPageLayoutSettings: PageLayoutSettings = {
  topbarPaddingX: 60,
  topbarPaddingTop: 18,
  categoryPaddingX: 60,
  categoryMarginTop: 0,
  categoryAlign: 'flex-start',
  cardGridPaddingX: 60,
  cardGridPaddingTop: 4,
  cardsPerRow: 6,
  cardHeight: 68,
  cardGapX: 16,
  cardGapY: 14,

  showLogo: true,
  logoUrl: '',
  logoSize: 38,
  showBrandName: true,
  brandName: '栖屿',
  brandNameFontSize: 18,
  brandNameColor: '#f8fafc',
  showBrandSubtitle: true,
  brandSubtitle: '个人导航',
  brandSubtitleFontSize: 12,
  brandSubtitleColor: 'rgba(226, 232, 240, 0.7)',

  showClock: true,
  clockFontSize: 20,
  clockColor: '#f8fafc',
  showDate: true,
  dateFontSize: 12,
  dateColor: 'rgba(226, 232, 240, 0.75)',

  showSearchBar: true,
  defaultSearchEngine: 'baidu',
  searchBarBlur: 20,
  searchBarOpacity: 0.45,
  searchBarEdgeHighlight: 0.28,
  hideCardDescription: false,
  showCategories: true,
}

const defaultNormalSettings: NormalGlassSettings = {
  blur: 12,
  opacity: 0.25,
  cornerRadius: 16,
  edgeHighlight: 0.2,
}

// 一键配色方案是静态配置，放模块级避免每次渲染重建
const COLOR_PALETTES = [
  {
    name: '马卡龙色系',
    colors: ['#fecdd3', '#bae6fd', '#fef08a', '#d9f99d', '#e9d5ff', '#fed7aa', '#ccfbf1', '#fbcfe8'],
  },
  {
    name: '莫兰蒂色系',
    colors: ['#a8a29e', '#94a3b8', '#818cf8', '#64748b', '#78716c', '#6b7280', '#9ca3af', '#57534e'],
  },
  {
    name: '赛博霓虹',
    colors: ['#38bdf8', '#c084fc', '#f472b6', '#4ade80', '#fb923c', '#22d3ee', '#f43f5e', '#a855f7'],
  },
  {
    name: '冰岛北欧',
    colors: ['#7dd3fc', '#a7f3d0', '#fde68a', '#f472b6', '#c4b5fd', '#818cf8', '#67e8f9', '#fca5a5'],
  },
  {
    name: '日落暖阳',
    colors: ['#fdba74', '#f87171', '#f43f5e', '#fb923c', '#fde047', '#fed7aa', '#fca5a5', '#fb7185'],
  },
  {
    name: '翡翠森林',
    colors: ['#34d399', '#2dd4bf', '#a7f3d0', '#86efac', '#10b981', '#14b8a6', '#059669', '#38bdf8'],
  },
]

const isExtensionEnv = () => {
  try {
    return typeof chrome !== 'undefined' && !!chrome.runtime && !!chrome.runtime.id
  } catch {
    return false
  }
}

const IS_EXTENSION = isExtensionEnv()

function AllCategoryPill({ isAllActive, allPillStyle, onSelect, onContextMenu }: { isAllActive: boolean; allPillStyle: React.CSSProperties; onSelect: (c: string) => void; onContextMenu: (e: React.MouseEvent, c: string) => void }) {
  const { setNodeRef } = useDroppable({ id: '全部' })
  return (
    <span ref={setNodeRef} className="category-item">
      <button
        type="button"
        className={isAllActive ? 'category-pill active' : 'category-pill'}
        onClick={() => onSelect('全部')}
        onContextMenu={(e) => onContextMenu(e, '全部')}
        style={allPillStyle}
      >
        全部
      </button>
    </span>
  )
}

function App() {
  // 1. 卡片与分组状态 (存储于 sync.json)
  const [cards, setCards] = useState<SiteCard[]>(() => {
    const saved = localStorage.getItem(CARDS_STORAGE_KEY)
    if (!saved) return defaultCards
    try {
      const parsed = JSON.parse(saved)
      return Array.isArray(parsed) && parsed.length > 0 ? parsed : defaultCards
    } catch {
      return defaultCards
    }
  })

  const [groups, setGroups] = useState<string[]>(() => {
    const saved = localStorage.getItem(GROUPS_STORAGE_KEY)
    if (!saved) return defaultGroups
    try {
      const parsed = JSON.parse(saved) as string[]
      return Array.isArray(parsed) && parsed.length > 0 ? parsed : defaultGroups
    } catch {
      return defaultGroups
    }
  })

  // 2. 各种个性化设置状态 (存储于 config.json)
  const [normalSettings, setNormalSettings] = useState<NormalGlassSettings>(() => {
    const saved = localStorage.getItem('liquid-nav-normal-glass')
    if (!saved) return defaultNormalSettings
    try {
      return { ...defaultNormalSettings, ...JSON.parse(saved) }
    } catch {
      return defaultNormalSettings
    }
  })

  const [pageLayoutSettings, setPageLayoutSettings] = useState<PageLayoutSettings>(() => {
    const saved = localStorage.getItem('auranav-page-layout')
    if (!saved) return defaultPageLayoutSettings
    try {
      return { ...defaultPageLayoutSettings, ...JSON.parse(saved) }
    } catch {
      return defaultPageLayoutSettings
    }
  })

  const [wallpaperSettings, setWallpaperSettings] = useState<WallpaperSettings>(() => {
    const saved = localStorage.getItem(WALLPAPER_KEY)
    if (!saved) return defaultWallpaperSettings
    try {
      const parsed = { ...defaultWallpaperSettings, ...JSON.parse(saved) }
      return {
        ...parsed,
        interval: Number.isFinite(Number(parsed.interval))
          ? Math.min(MAX_INTERVAL_SECONDS, Math.max(3, Number(parsed.interval)))
          : defaultWallpaperSettings.interval,
      }
    } catch {
      return defaultWallpaperSettings
    }
  })
  const [intervalDraft, setIntervalDraft] = useState(() => String(wallpaperSettings.interval))

  const [localWallpapers, setLocalWallpapers] = useState<string[]>(() => {
    const saved = localStorage.getItem(LOCAL_WALLPAPERS_KEY)
    if (!saved) return []
    try {
      const parsed = JSON.parse(saved)
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  })

  const [storedIcons, setStoredIcons] = useState<string[]>(() => {
    const saved = localStorage.getItem(STORED_ICONS_KEY)
    if (!saved) return []
    try {
      const parsed = JSON.parse(saved)
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  })

  const [selectedWallpaperUrls, setSelectedWallpaperUrls] = useState<string[]>(() => {
    const saved = localStorage.getItem(SELECTED_WALLPAPERS_KEY)
    if (saved) {
      try {
        const parsed = JSON.parse(saved)
        if (Array.isArray(parsed) && parsed.length > 0) return parsed
      } catch {}
    }
    return [DEFAULT_FALLBACK_WALLPAPER]
  })

  const lastLocalMutationTime = useRef<number>(0)
  const isInitialLoad = useRef<boolean>(true)

  const [bingWallpaper, setBingWallpaper] = useState<string>(DEFAULT_FALLBACK_WALLPAPER)
  const [bingRefreshKey, setBingRefreshKey] = useState(0)
  const [isBingLoading, setIsBingLoading] = useState(false)
  const [bingWallpaperError, setBingWallpaperError] = useState(false)
  const [currentWallpaperIndex, setCurrentWallpaperIndex] = useState(0)
  const [selectedCategory, setSelectedCategory] = useState<string>(() => {
    const savedGroups = localStorage.getItem(GROUPS_STORAGE_KEY)
    if (savedGroups) {
      try {
        const parsed = JSON.parse(savedGroups) as string[]
        if (Array.isArray(parsed) && parsed.length > 0) return parsed[0]
      } catch {}
    }
    return defaultGroups[0] ?? '开发'
  })

  // 安全写本地缓存 (插件模式下同步写 chrome.storage.local)
  const safeSaveLocal = (key: string, value: any) => {
    try {
      const valStr = typeof value === 'string' ? value : JSON.stringify(value)
      localStorage.setItem(key, valStr)
      if (IS_EXTENSION && typeof chrome !== 'undefined' && chrome.storage?.local) {
        chrome.storage.local.set({ [key]: valStr })
      }
    } catch {}
  }

  // 服务端自动同步函数
  const autoSyncToServer = useMemo(() => {
    let timer: number | null = null
    return (syncPayload: any, configPayload: any) => {
      if (timer) window.clearTimeout(timer)
      timer = window.setTimeout(async () => {
        try {
          // 卡片与设置并行写入，避免串行等待两次往返
          await Promise.all([
            fetch('/api/sync', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(syncPayload),
            }),
            fetch('/api/config', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(configPayload),
            }),
          ])
        } catch {}
      }, 600)
    }
  }, [])

  // 监听状态改变并同步写本地及服务端 (使用 200ms 防抖避免拖拽 slider 时高频写磁盘)
  useEffect(() => {
    const timer = setTimeout(() => {
      safeSaveLocal(CARDS_STORAGE_KEY, cards)
      safeSaveLocal(GROUPS_STORAGE_KEY, groups)
      safeSaveLocal('liquid-nav-normal-glass', normalSettings)
      safeSaveLocal('auranav-page-layout', pageLayoutSettings)
      safeSaveLocal(WALLPAPER_KEY, wallpaperSettings)
      safeSaveLocal(LOCAL_WALLPAPERS_KEY, localWallpapers)
      safeSaveLocal(STORED_ICONS_KEY, storedIcons)
      safeSaveLocal(SELECTED_WALLPAPERS_KEY, selectedWallpaperUrls)
    }, 200)

    if (isInitialLoad.current) {
      isInitialLoad.current = false
      return () => clearTimeout(timer)
    }

    lastLocalMutationTime.current = Date.now()

    const syncPayload = {
      version: '1.0',
      syncTime: lastLocalMutationTime.current,
      cards,
      groups,
    }

    const configPayload = {
      version: '1.0',
      syncTime: lastLocalMutationTime.current,
      normalSettings,
      pageLayoutSettings,
      wallpaperSettings,
      wallpaperSelectionMode,
      localWallpapers,
      storedIcons,
      selectedWallpaperUrls,
    }

    autoSyncToServer(syncPayload, configPayload)

    return () => clearTimeout(timer)
  }, [cards, groups, normalSettings, pageLayoutSettings, wallpaperSettings, localWallpapers, storedIcons, selectedWallpaperUrls, autoSyncToServer])

  // 从服务端初始化及轮询加载 sync.json 和 config.json
  useEffect(() => {
    // 记录上一次服务端返回的原文，内容没变就跳过 setState
    let lastSyncText = ''
    let lastConfigText = ''

    const loadServerData = async () => {
      // 标签页在后台时不轮询，省请求也省电
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      if (Date.now() - lastLocalMutationTime.current < 3000) return

      try {
        // 1. 读取 sync.json
        const syncRes = await fetch('/api/sync', { cache: 'no-store' })
        if (syncRes.ok) {
          const syncText = await syncRes.text()
          if (syncText && syncText !== lastSyncText) {
            lastSyncText = syncText
            const syncData = JSON.parse(syncText)
            if (syncData && Array.isArray(syncData.cards) && syncData.cards.length > 0) {
              setCards(syncData.cards)
              if (Array.isArray(syncData.groups) && syncData.groups.length > 0) {
                setGroups(syncData.groups)
                setSelectedCategory((prev) => {
                  if (prev === '全部' || !syncData.groups.includes(prev)) {
                    return syncData.groups[0] ?? '开发'
                  }
                  return prev
                })
              }
            }
          }
        }

        // 2. 读取 config.json
        const configRes = await fetch('/api/config', { cache: 'no-store' })
        if (configRes.ok) {
          const configText = await configRes.text()
          if (configText !== lastConfigText) {
            lastConfigText = configText
            const configData = JSON.parse(configText || '{}')
            if (configData) {
              if (configData.normalSettings) setNormalSettings(configData.normalSettings)
              if (configData.pageLayoutSettings) setPageLayoutSettings(configData.pageLayoutSettings)
              if (configData.wallpaperSettings) setWallpaperSettings(configData.wallpaperSettings)
              if (Array.isArray(configData.localWallpapers)) setLocalWallpapers(configData.localWallpapers)
              if (Array.isArray(configData.storedIcons)) setStoredIcons(configData.storedIcons)
              if (Array.isArray(configData.selectedWallpaperUrls) && configData.selectedWallpaperUrls.length > 0) {
                setSelectedWallpaperUrls(configData.selectedWallpaperUrls)
              }
            }
          }
        }
      } catch {}
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') loadServerData()
    }

    loadServerData()
    const interval = setInterval(loadServerData, 8000)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      clearInterval(interval)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [])

  // 上传图片（图标/壁纸）到服务器磁盘目录（/app/data/icons 或 /app/data/wallpapers）
  const uploadImageToServer = async (file: File, type: 'icon' | 'wallpaper'): Promise<string> => {
    try {
      const base64 = await compressImage(file, type === 'icon' ? 128 : 1920, type === 'icon' ? 128 : 1080, 0.85)
      const res = await fetch('/api/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type, base64 }),
      })
      const data = await res.json()
      if (res.ok && data.success && data.url) {
        return data.url
      }
      return base64
    } catch {
      return await compressImage(file)
    }
  }

  // 选图模式自动判定：仅选中 1 张时为单图模式，选中 2 张及以上时自动升级为轮播模式
  const wallpaperSelectionMode = selectedWallpaperUrls.length > 1 ? 'carousel' : 'single'

  const handleWallpaperSelectionModeChange = (mode: 'single' | 'carousel') => {
    if (mode === 'single') {
      if (selectedWallpaperUrls.length > 1) {
        setSelectedWallpaperUrls([selectedWallpaperUrls[currentWallpaperIndex % selectedWallpaperUrls.length] || selectedWallpaperUrls[0] || bingWallpaper])
      }
    } else {
      if (selectedWallpaperUrls.length === 1) {
        const onlineUrls = getOnlineWallpapers(bingWallpaper, bingRefreshKey).map((item) => item.url)
        const secondWallpaper = onlineUrls.find((u) => u !== selectedWallpaperUrls[0]) || localWallpapers[0] || DEFAULT_FALLBACK_WALLPAPER
        setSelectedWallpaperUrls([selectedWallpaperUrls[0]!, secondWallpaper])
      }
    }
  }

  // 点击选壁纸 (单图模式下点击直接替换当前单图；轮播模式下多选勾选/取消)
  const handleToggleSelectWallpaper = (url: string) => {
    setSelectedWallpaperUrls((prev) => {
      if (prev.includes(url)) {
        if (prev.length <= 1) return prev
        return prev.filter((item) => item !== url)
      } else {
        if (prev.length === 1 && wallpaperSelectionMode === 'single') {
          return [url]
        }
        return [...prev, url]
      }
    })
    setCurrentWallpaperIndex(0)
  }

  // 加载 Bing 每日壁纸
  useEffect(() => {
    let active = true
    async function loadBingWallpaper() {
      const today = new Date().toISOString().slice(0, 10)
      const cachedDate = localStorage.getItem('liquid-nav-bing-date')
      const cachedUrl = localStorage.getItem('liquid-nav-bing-url')

      if (cachedDate === today && cachedUrl) {
        if (active) setBingWallpaper(cachedUrl)
        return
      }

      setIsBingLoading(true)
      setBingWallpaperError(false)
      try {
        const response = await fetch(`/api/bing-wallpaper?format=js&idx=0&n=1&mkt=zh-CN&_=${Date.now()}`, { cache: 'no-store' })
        if (!response.ok) throw new Error('壁纸请求失败')
        const data = await response.json()
        const imageUrl = data?.images?.[0]?.url
        if (!imageUrl) throw new Error('未获取到每日壁纸')
        const fullUrl = /^https?:\/\//i.test(imageUrl) ? imageUrl : `https://www.bing.com${imageUrl}`

        if (active) {
          setBingWallpaper(fullUrl)
          localStorage.setItem('liquid-nav-bing-date', today)
          localStorage.setItem('liquid-nav-bing-url', fullUrl)
        }
      } catch {
        if (active) {
          if (cachedUrl) setBingWallpaper(cachedUrl)
          setBingWallpaperError(true)
        }
      } finally {
        if (active) setIsBingLoading(false)
      }
    }

    loadBingWallpaper()
    return () => { active = false }
  }, [bingRefreshKey])

  // 壁纸轮播定时器（仅在多图轮播模式且勾选了多张壁纸时开启；单图固定模式下绝对不轮播）
  useEffect(() => {
    if (wallpaperSelectionMode === 'single' || selectedWallpaperUrls.length <= 1) return

    const intervalMs = wallpaperSettings.interval * 1000
    let remainingMs = intervalMs
    let active = true
    let timer: number

    const scheduleNextRotation = () => {
      const delay = Math.min(remainingMs, MAX_TIMEOUT_DELAY)
      timer = window.setTimeout(() => {
        if (!active) return

        remainingMs -= delay
        if (remainingMs <= 0) {
          setCurrentWallpaperIndex((prev) => (prev + 1) % selectedWallpaperUrls.length)
          remainingMs = intervalMs
        }

        scheduleNextRotation()
      }, delay)
    }

    scheduleNextRotation()

    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [wallpaperSettings.interval, selectedWallpaperUrls.length, wallpaperSelectionMode])

  // 当前主屏背景显示的壁纸（100% 来源于用户勾选的 selectedWallpaperUrls）
  const currentWallpaper = useMemo(() => {
    if (selectedWallpaperUrls.length > 0) {
      const idx = currentWallpaperIndex % selectedWallpaperUrls.length
      return selectedWallpaperUrls[idx] ?? selectedWallpaperUrls[0] ?? DEFAULT_FALLBACK_WALLPAPER
    }
    return DEFAULT_FALLBACK_WALLPAPER
  }, [currentWallpaperIndex, selectedWallpaperUrls])

  const [resolvedWallpaper, setResolvedWallpaper] = useState<string>('')

  useEffect(() => {
    if (!currentWallpaper) {
      setResolvedWallpaper('')
      return
    }

    if (currentWallpaper.startsWith('data:') || currentWallpaper.startsWith('blob:')) {
      setResolvedWallpaper(currentWallpaper)
      return
    }

    let active = true
    let objectUrl = ''
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 15000)

    async function loadBlobWallpaper() {
      try {
        const res = await fetch(currentWallpaper, { mode: 'cors', signal: controller.signal })
        const blob = await res.blob()
        objectUrl = URL.createObjectURL(blob)
        if (active) setResolvedWallpaper(objectUrl)
      } catch {
        if (active) setResolvedWallpaper(currentWallpaper)
      } finally {
        window.clearTimeout(timer)
      }
    }

    loadBlobWallpaper()

    return () => {
      active = false
      window.clearTimeout(timer)
      controller.abort()
      // 轮播换图时必须释放上一张的 blob URL，否则长时间挂机会持续占用内存
      if (objectUrl) {
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
      }
    }
  }, [currentWallpaper])

  // 配色方案与交互方法
  const [currentPaletteIndex, setCurrentPaletteIndex] = useState(0)

  const handleApplyColorPalette = () => {
    const nextIndex = (currentPaletteIndex + 1) % COLOR_PALETTES.length
    setCurrentPaletteIndex(nextIndex)
    const palette = COLOR_PALETTES[nextIndex]

    setCards((prevCards) => {
      let groupCardIndex = 0
      return prevCards.map((card) => {
        const isInCurrentGroup = selectedCategory === '全部' || card.category === selectedCategory
        if (!isInCurrentGroup) return card

        const newCard = {
          ...card,
          accent: palette.colors[groupCardIndex % palette.colors.length],
        }
        groupCardIndex++
        return newCard
      })
    })
  }

  const handleClearAllCardColors = () => {
    setCards((prevCards) =>
      prevCards.map((card) => {
        const isInCurrentGroup = selectedCategory === '全部' || card.category === selectedCategory
        if (!isInCurrentGroup) return card
        return {
          ...card,
          accent: '',
        }
      }),
    )
  }

  const updateNormalGlass = <K extends keyof NormalGlassSettings>(key: K, value: NormalGlassSettings[K]) => {
    setNormalSettings((prev) => ({ ...prev, [key]: value }))
  }

  const [isEditing, setIsEditing] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [showQuickMenu, setShowQuickMenu] = useState(false)
  const [settingsCategory, setSettingsCategory] = useState<'wallpaper' | 'glass' | 'page' | 'account' | 'backup' | 'storage' | 'about'>('wallpaper')
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(() => {
    if (IS_EXTENSION) return true
    return localStorage.getItem('liquid-nav-auth') === 'true'
  })

  const [credentials] = useState<Credentials>(() => {
    const saved = localStorage.getItem('liquid-nav-credentials')
    if (!saved) return { username: 'admin', password: 'admin123' }
    try {
      return JSON.parse(saved)
    } catch {
      return { username: 'admin', password: 'admin123' }
    }
  })

  const [showForm, setShowForm] = useState(false)
  const [editingCardId, setEditingCardId] = useState<string | null>(null)
  const [showGroupForm, setShowGroupForm] = useState(false)
  const [newGroupName, setNewGroupName] = useState('')
  const [editingGroup, setEditingGroup] = useState<string | null>(null)
  const [groupColorDraft, setGroupColorDraft] = useState<string>('')
  const [groupContextMenu, setGroupContextMenu] = useState<{ x: number; y: number; category: string } | null>(null)
  const [form, setForm] = useState({
    title: '',
    url: '',
    description: '',
    icon: '',
    category: groups[0] ?? '开发',
    accent: '#a5b4fc',
  })

  const appShellRef = useRef<HTMLDivElement>(null)
  const quickMenuRef = useRef<HTMLDivElement>(null)
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 160, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const customCollisionDetection: CollisionDetection = useCallback((args) => {
    const pointerCollisions = pointerWithin(args)
    if (pointerCollisions.length > 0) {
      return pointerCollisions
    }
    return closestCenter(args)
  }, [])

  useEffect(() => {
    if (!showQuickMenu) return
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (!quickMenuRef.current?.contains(event.target as Node)) setShowQuickMenu(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowQuickMenu(false)
    }
    document.addEventListener('pointerdown', closeOnOutsidePointer)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [showQuickMenu])

  const [scrollProgress, setScrollProgress] = useState(0)

  // 监听页面真实滚动进度，实时推动左侧指示器三条横线上下平滑滑行
  useEffect(() => {
    if (!isEditing) return

    const updateScrollProgress = () => {
      const shell = appShellRef.current || document.documentElement
      const scrollTop = shell.scrollTop || window.scrollY || document.documentElement.scrollTop
      const scrollHeight = shell.scrollHeight || document.documentElement.scrollHeight
      const clientHeight = shell.clientHeight || window.innerHeight
      const maxScroll = Math.max(1, scrollHeight - clientHeight)
      const ratio = Math.min(1, Math.max(0, scrollTop / maxScroll))
      setScrollProgress(ratio)
    }

    updateScrollProgress()

    const shell = appShellRef.current
    window.addEventListener('scroll', updateScrollProgress, { passive: true })
    if (shell) {
      shell.addEventListener('scroll', updateScrollProgress, { passive: true })
    }

    return () => {
      window.removeEventListener('scroll', updateScrollProgress)
      if (shell) {
        shell.removeEventListener('scroll', updateScrollProgress)
      }
    }
  }, [isEditing])

  useEffect(() => {
    if (!groupContextMenu) return
    const closeMenu = (e: PointerEvent) => {
      const menuEl = document.querySelector('.group-context-menu')
      if (menuEl && menuEl.contains(e.target as Node)) {
        return
      }
      setGroupContextMenu(null)
    }
    const handleKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setGroupContextMenu(null) }
    document.addEventListener('pointerdown', closeMenu)
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('pointerdown', closeMenu)
      document.removeEventListener('keydown', handleKey)
    }
  }, [groupContextMenu])

  useEffect(() => {
    setIntervalDraft(String(wallpaperSettings.interval))
  }, [wallpaperSettings.interval])

  // 上传单图标 (保存到 data/icons 文件夹)
  const handleIconFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    try {
      const fileUrl = await uploadImageToServer(file, 'icon')
      setForm((prev) => ({ ...prev, icon: fileUrl }))
    } catch (error) {
      console.error('处理图标失败', error)
      alert('处理图标图片失败，请重试')
    } finally {
      event.target.value = ''
    }
  }

  // 批量上传图标 (保存到 data/icons 文件夹)
  const handleBatchUploadIcons = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? [])
    if (!files.length) return

    try {
      const uploadedUrls = await Promise.all(
        files.map((file) => uploadImageToServer(file, 'icon')),
      )
      setStoredIcons((prev) => [...prev, ...uploadedUrls])
    } catch (error) {
      console.error('批量上传图标失败', error)
      alert('批量上传图标失败，请重试')
    } finally {
      event.target.value = ''
    }
  }

  // 上传本地壁纸 (保存到 data/wallpapers 文件夹)
  const handleWallpaperFiles = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? [])
    if (!files.length) return

    try {
      const uploadedUrls = await Promise.all(
        files.map((file) => uploadImageToServer(file, 'wallpaper')),
      )
      const nextImages = [...localWallpapers, ...uploadedUrls]
      setLocalWallpapers(nextImages)
      setSelectedWallpaperUrls(uploadedUrls)
      setCurrentWallpaperIndex(0)
    } catch (error) {
      console.error('处理本地壁纸失败', error)
      alert('处理本地壁纸失败，请重试')
    } finally {
      event.target.value = ''
    }
  }

  const clearLocalWallpapers = () => {
    setLocalWallpapers([])
    setSelectedWallpaperUrls([bingWallpaper])
    setCurrentWallpaperIndex(0)
  }

  const commitWallpaperInterval = () => {
    const parsedInterval = Number(intervalDraft)
    const interval = Number.isFinite(parsedInterval)
      ? Math.min(MAX_INTERVAL_SECONDS, Math.max(3, Math.round(parsedInterval)))
      : wallpaperSettings.interval
    setWallpaperSettings((prev) => ({ ...prev, interval }))
    setIntervalDraft(String(interval))
  }

  const openAddCard = () => {
    setEditingCardId(null)
    setForm({
      title: '',
      url: '',
      description: '',
      icon: '',
      category: selectedCategory === '全部' ? groups[0] ?? '' : selectedCategory,
      accent: '#a5b4fc',
    })
    setShowForm(true)
  }

  const openEditCard = useCallback((card: SiteCard) => {
    setEditingCardId(card.id)
    setForm({
      title: card.title,
      url: card.url,
      description: card.description,
      icon: card.icon,
      category: card.category,
      accent: card.accent,
    })
    setShowForm(true)
  }, [])

  const saveCard = () => {
    const title = form.title.trim()
    const url = form.url.trim()
    if (!title || !url) return

    const defaultIcon = title.slice(0, 2)
    const icon = form.icon.trim() || defaultIcon

    if (editingCardId) {
      setCards((prev) =>
        prev.map((card) =>
          card.id === editingCardId
            ? {
                ...card,
                title,
                url: /^https?:\/\//i.test(url) ? url : `https://${url}`,
                description: form.description.trim(),
                icon,
                category: groups.includes(form.category) ? form.category : groups[0] ?? '',
                accent: form.accent,
              }
            : card
        )
      )
    } else {
      const nextCard: SiteCard = {
        id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
        title,
        url: /^https?:\/\//i.test(url) ? url : `https://${url}`,
        description: form.description.trim(),
        icon,
        category: groups.includes(form.category) ? form.category : groups[0] ?? '',
        accent: form.accent,
      }
      setCards((prev) => [nextCard, ...prev])
    }

    setForm({
      title: '',
      url: '',
      description: '',
      icon: '',
      category: groups[0] ?? '',
      accent: '#a5b4fc',
    })
    setEditingCardId(null)
    setShowForm(false)
  }

  const removeCard = useCallback((id: string) => {
    setCards((prev) => prev.filter((card) => card.id !== id))
  }, [])

  // 打开创建分组模态框
  const openAddGroupModal = () => {
    setEditingGroup(null)
    setNewGroupName('')
    setGroupColorDraft('')
    setShowGroupForm(true)
  }

  // 打开编辑分组模态框
  const openEditGroupModal = (category: string) => {
    setEditingGroup(category)
    setNewGroupName(category)
    setGroupColorDraft(pageLayoutSettings.groupColors?.[category] || '')
    setShowGroupForm(true)
  }

  // 保存分组 (新建 或 编辑)
  const handleSaveGroup = () => {
    const trimmedName = newGroupName.trim()
    if (!trimmedName) return

    const currentColors = pageLayoutSettings.groupColors || {}

    if (editingGroup) {
      const oldName = editingGroup
      // 1. 如果修改了分组名称 -> 更新 groups 列表中的名称，并将该分组下所有卡片的 category 同步更新！
      if (oldName !== trimmedName) {
        setGroups((prev) => prev.map((g) => (g === oldName ? trimmedName : g)))
        setCards((prevCards) =>
          prevCards.map((card) =>
            card.category === oldName ? { ...card, category: trimmedName } : card
          )
        )
        if (selectedCategory === oldName) {
          setSelectedCategory(trimmedName)
        }
      }

      // 2. 更新分组胶囊颜色
      const updatedColors = { ...currentColors }
      if (oldName !== trimmedName) {
        delete updatedColors[oldName]
      }
      if (groupColorDraft) {
        updatedColors[trimmedName] = groupColorDraft
      } else {
        delete updatedColors[trimmedName]
      }

      setPageLayoutSettings((prev) => ({
        ...prev,
        groupColors: updatedColors,
      }))
    } else {
      // 新建分组
      if (groups.includes(trimmedName)) return
      setGroups((prev) => [...prev, trimmedName])
      setSelectedCategory(trimmedName)

      if (groupColorDraft) {
        setPageLayoutSettings((prev) => ({
          ...prev,
          groupColors: {
            ...(prev.groupColors || {}),
            [trimmedName]: groupColorDraft,
          },
        }))
      }
    }

    setEditingGroup(null)
    setNewGroupName('')
    setGroupColorDraft('')
    setShowGroupForm(false)
  }

  // 删除某个分组，并同时删除该分组下的所有卡片！【全部】不可删除。
  const confirmDeleteGroup = (category: string) => {
    if (category === '全部' || groups.length <= 1) {
      alert('【全部】及默认唯一分组不可删除！')
      return
    }

    const cardCount = cards.filter((c) => c.category === category).length
    const confirmMsg = cardCount > 0
      ? `⚠️ 确定要删除分组【${category}】吗？\n该分组下的 ${cardCount} 个网址卡片将被一并彻底删除，且不可撤销！`
      : `确定要删除分组【${category}】吗？`

    if (!window.confirm(confirmMsg)) return

    const remainingGroups = groups.filter((g) => g !== category)

    setGroups(remainingGroups)
    // 关键功能：同时删除该分组下的所有卡片！
    setCards((prevCards) => prevCards.filter((card) => card.category !== category))

    if (selectedCategory === category) {
      setSelectedCategory('全部')
    }

    if (pageLayoutSettings.groupColors?.[category]) {
      setPageLayoutSettings((prev) => {
        const nextColors = { ...(prev.groupColors || {}) }
        delete nextColors[category]
        return { ...prev, groupColors: nextColors }
      })
    }
  }

  // 分组右键菜单回调 (【全部】胶囊也可右键，但仅有编辑选项，无删除选项)
  const handleGroupContextMenu = (event: React.MouseEvent, category: string) => {
    event.preventDefault()
    event.stopPropagation()
    setGroupContextMenu({
      x: Math.min(event.clientX, window.innerWidth - 120),
      y: Math.min(event.clientY, window.innerHeight - 100),
      category,
    })
  }

  const [activeDragId, setActiveDragId] = useState<string | null>(null)
  const [isShrunkAbove, setIsShrunkAbove] = useState(false)
  const dragGrabOffsetRef = useRef<{ x: number; y: number }>({ x: 90, y: 34 })

  const handleDragStart = (event: DragStartEvent) => {
    setActiveDragId(String(event.active.id))
    setIsShrunkAbove(false)

    try {
      const activator = event.activatorEvent as any
      const clientX = activator?.clientX ?? activator?.touches?.[0]?.clientX ?? activator?.changedTouches?.[0]?.clientX
      const clientY = activator?.clientY ?? activator?.touches?.[0]?.clientY ?? activator?.changedTouches?.[0]?.clientY
      const initialRect = event.active.rect.current.initial
      if (clientX !== undefined && clientY !== undefined && initialRect) {
        dragGrabOffsetRef.current = {
          x: Math.round(clientX - initialRect.left),
          y: Math.round(clientY - initialRect.top),
        }
      } else {
        dragGrabOffsetRef.current = { x: 90, y: 34 }
      }
    } catch {
      dragGrabOffsetRef.current = { x: 90, y: 34 }
    }
  }

  const handleDragMove = (event: DragMoveEvent) => {
    const activeIdStr = String(event.active.id)
    const isCard = cards.some((c) => c.id === activeIdStr)
    if (!isCard) return

    const overIdStr = event.over ? String(event.over.id) : ''
    const isOverGroup = groups.includes(overIdStr) || overIdStr === '全部'

    let isAboveThreshold = false
    const floatingBarEl = document.querySelector('.floating-edit-card') || document.querySelector('.category-bar')
    if (floatingBarEl) {
      const rect = floatingBarEl.getBoundingClientRect()
      const currentY = event.active.rect.current.translated?.top
      if (currentY !== undefined && currentY <= rect.bottom + 20) {
        isAboveThreshold = true
      }
    }

    setIsShrunkAbove(isOverGroup || isAboveThreshold)
  }

  // 统一拖拽处理：支持【卡片交换排序】、【分组胶囊交换排序】以及【卡片直接拖拽到分组胶囊进行跨组归类】
  const handleDragEnd = (event: DragEndEvent) => {
    setActiveDragId(null)
    setIsShrunkAbove(false)

    const { active, over } = event
    if (!over || active.id === over.id) return

    const activeIdStr = String(active.id)
    const overIdStr = String(over.id)

    // 1. 拖拽的是【分组胶囊】
    if (groups.includes(activeIdStr)) {
      if (groups.includes(overIdStr)) {
        const oldIndex = groups.indexOf(activeIdStr)
        const newIndex = groups.indexOf(overIdStr)
        if (oldIndex >= 0 && newIndex >= 0) {
          setGroups((prev) => arrayMove(prev, oldIndex, newIndex))
        }
      }
      return
    }

    // 2. 拖拽的是【网址卡片】
    const draggedCard = cards.find((c) => c.id === activeIdStr)
    if (!draggedCard) return

    // 2.1: 卡片拖拽放置到了【分组胶囊】上 -> 自动跨分组归类！
    if (groups.includes(overIdStr)) {
      setCards((prevCards) =>
        prevCards.map((card) =>
          card.id === activeIdStr ? { ...card, category: overIdStr } : card
        )
      )
      return
    }

    // 2.2: 卡片拖拽放置到了【另一个卡片】上 -> 调整视图中的卡片排序
    const previousIndex = filteredCards.findIndex((card) => card.id === activeIdStr)
    const nextIndex = filteredCards.findIndex((card) => card.id === overIdStr)
    if (previousIndex < 0 || nextIndex < 0) return

    const reorderedVisibleCards = arrayMove(filteredCards, previousIndex, nextIndex)
    setCards((previousCards) => {
      let visibleIndex = 0
      return previousCards.map((card) => {
        const visible = pageLayoutSettings.showCategories === false || selectedCategory === '全部' || card.category === selectedCategory
        if (!visible) return card
        return reorderedVisibleCards[visibleIndex++] ?? card
      })
    })
  }

  const handleDeleteStoredIcon = (index: number) => {
    setStoredIcons((prev) => prev.filter((_, i) => i !== index))
  }

  // 一键拉取当前分组/全部网站在线图标
  const handleFetchAllSiteFavicons = () => {
    let updatedCount = 0
    let skippedCount = 0

    // 先同步计算出新列表再 setState：之前用函数式更新，alert 里读到的计数永远是 0
    const nextCards = cards.map((card) => {
      const isInCurrentGroup = selectedCategory === '全部' || card.category === selectedCategory
      if (!isInCurrentGroup) return card

      const isUserUploaded =
        /^data:image\//i.test(card.icon) || /^blob:/i.test(card.icon) || card.icon.startsWith('/data/')

      if (isUserUploaded) {
        skippedCount++
        return card
      }

      let rawUrl = card.url.trim()
      if (!rawUrl) return card

      if (!/^https?:\/\//i.test(rawUrl)) {
        rawUrl = 'https://' + rawUrl
      }

      try {
        const urlObj = new URL(rawUrl)
        updatedCount++
        return { ...card, icon: `${urlObj.origin}/favicon.ico` }
      } catch {
        return card
      }
    })

    if (updatedCount > 0) setCards(nextCards)

    const groupScopeName = selectedCategory === '全部' ? '所有分组' : `【${selectedCategory}】分组`
    alert(
      `✅ 已完成 ${groupScopeName} 的图标更新！\n成功拉取了 ${updatedCount} 个网站的在线图标` +
        (skippedCount > 0 ? `，已自动跳过 ${skippedCount} 个您手动上传的图标。` : '。')
    )
  }

  // 手动触发一键同步
  const handleSyncData = async () => {
    const syncPayload = { version: '1.0', syncTime: Date.now(), cards, groups }
    const configPayload = {
      version: '1.0',
      syncTime: Date.now(),
      normalSettings,
      pageLayoutSettings,
      wallpaperSettings,
      localWallpapers,
      storedIcons,
      selectedWallpaperUrls,
    }

    try {
      const resSync = await fetch('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(syncPayload),
      })
      const resConfig = await fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(configPayload),
      })

      if (resSync.ok && resConfig.ok) {
        alert('🌐 云端数据与系统设置已同步保存至 /app/data/ (sync.json 与 config.json)！')
      } else {
        alert('本地已保存，但云端服务器写入失败。')
      }
    } catch {
      alert('已保存至本地浏览器存储。')
    }
  }

  const filteredCards = useMemo(() => {
    if (pageLayoutSettings.showCategories === false) {
      return cards
    }
    return cards.filter((card) => {
      return selectedCategory === '全部' || card.category === selectedCategory
    })
  }, [cards, selectedCategory, pageLayoutSettings.showCategories])

  const [cardContextMenu, setCardContextMenu] = useState<{ x: number; y: number; card: SiteCard } | null>(null)

  const handleCardContextMenu = useCallback((e: React.MouseEvent, card: SiteCard) => {
    setCardContextMenu({ x: e.clientX, y: e.clientY, card })
  }, [])

  useEffect(() => {
    if (!cardContextMenu) return
    const closeMenu = (e: PointerEvent) => {
      const menuEl = document.querySelector('.card-context-menu')
      if (menuEl && menuEl.contains(e.target as Node)) {
        return
      }
      setCardContextMenu(null)
    }
    const handleKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setCardContextMenu(null) }
    document.addEventListener('pointerdown', closeMenu)
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('pointerdown', closeMenu)
      document.removeEventListener('keydown', handleKey)
    }
  }, [cardContextMenu])

  if (!isAuthenticated) {
    return (
      <LoginModal
        credentials={credentials}
        onLoginSuccess={() => {
          setIsAuthenticated(true)
        }}
      />
    )
  }

  return (
    <div className="app-shell" ref={appShellRef}>
      <div className="wallpaper-layer">
        {resolvedWallpaper && (
          <img
            src={resolvedWallpaper}
            referrerPolicy="no-referrer"
            alt="wallpaper"
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              filter: `blur(${wallpaperSettings.blur}px) brightness(0.9) saturate(1.1)`,
              transform: 'scale(1.05)',
            }}
          />
        )}
      </div>
      <div className="wallpaper-overlay" />
      <DndContext sensors={sensors} collisionDetection={customCollisionDetection} onDragStart={handleDragStart} onDragMove={handleDragMove} onDragEnd={handleDragEnd}>

        <Header
          isEditing={isEditing}
          onToggleEditing={() => setIsEditing((prev) => !prev)}
          onOpenSettings={() => setShowSettings(true)}
          showQuickMenu={showQuickMenu}
          onToggleQuickMenu={() => setShowQuickMenu((prev) => !prev)}
          quickMenuRef={quickMenuRef}
          pageLayoutSettings={pageLayoutSettings}
          style={{
            paddingLeft: `${pageLayoutSettings.topbarPaddingX}px`,
            paddingRight: `${pageLayoutSettings.topbarPaddingX}px`,
            paddingTop: `${pageLayoutSettings.topbarPaddingTop}px`,
          }}
        />

        <div className="content-area">
          <main className="main-panel">
            {((pageLayoutSettings.showCategories !== false || pageLayoutSettings.showSearchBar) || isEditing) && (
              <div
                className="category-bar"
                style={{
                  position: 'relative',
                  paddingLeft: `${pageLayoutSettings.categoryPaddingX}px`,
                  paddingRight: `${pageLayoutSettings.categoryPaddingX}px`,
                  marginTop: `${pageLayoutSettings.categoryMarginTop}px`,
                  justifyContent: pageLayoutSettings.showCategories === false && pageLayoutSettings.showSearchBar
                    ? 'center'
                    : pageLayoutSettings.showSearchBar && pageLayoutSettings.categoryAlign === 'center'
                      ? 'flex-start'
                      : pageLayoutSettings.categoryAlign,
                }}
              >
                {/* 固定与自定义分组列表 */}
                {(() => {
                  const pillBlur = pageLayoutSettings.searchBarBlur ?? 20
                  const pillOpacity = pageLayoutSettings.searchBarOpacity ?? 0.45
                  const pillEdge = pageLayoutSettings.searchBarEdgeHighlight ?? 0.28
                  const isAllActive = selectedCategory === '全部'

                  const allPillColor = pageLayoutSettings.groupColors?.['全部'] || ''
                  const hasAllCustomColor = !!allPillColor

                  const allPillStyle: React.CSSProperties = {
                    backdropFilter: pillBlur > 0 ? `blur(${pillBlur}px) saturate(160%)` : 'none',
                    WebkitBackdropFilter: pillBlur > 0 ? `blur(${pillBlur}px) saturate(160%)` : 'none',
                    background: isAllActive
                      ? (hasAllCustomColor
                          ? `linear-gradient(135deg, ${allPillColor}, ${allPillColor}88)`
                          : `linear-gradient(135deg, rgba(191, 219, 254, ${Math.min(0.85, pillOpacity + 0.15)}), rgba(255, 255, 255, ${Math.min(0.5, pillOpacity * 0.6)}))` )
                      : (hasAllCustomColor
                          ? (allPillColor.startsWith('#') ? `${allPillColor}38` : allPillColor)
                          : `rgba(15, 23, 42, ${pillOpacity})`),
                    border: `1px solid ${hasAllCustomColor
                      ? (allPillColor.startsWith('#') ? `${allPillColor}a0` : allPillColor)
                      : (isAllActive ? `rgba(255, 255, 255, ${Math.min(1, pillEdge + 0.35)})` : `rgba(255, 255, 255, ${pillEdge})`)}`,
                    boxShadow: isAllActive && hasAllCustomColor
                      ? `0 0 16px ${allPillColor.startsWith('#') ? `${allPillColor}80` : allPillColor}`
                      : `inset 0 1px 0 rgba(255, 255, 255, ${Math.min(1, pillEdge * 0.7)}), 0 5px 14px rgba(15, 23, 42, ${Math.min(0.5, pillOpacity * 0.5)})`,
                  }

                  const addBtnStyle: React.CSSProperties = {
                    backdropFilter: pillBlur > 0 ? `blur(${pillBlur}px) saturate(160%)` : 'none',
                    WebkitBackdropFilter: pillBlur > 0 ? `blur(${pillBlur}px) saturate(160%)` : 'none',
                    background: `rgba(15, 23, 42, ${Math.max(0.15, pillOpacity * 0.5)})`,
                    border: `1px dashed rgba(255, 255, 255, ${Math.min(1, pillEdge + 0.2)})`,
                    boxShadow: `inset 0 1px 0 rgba(255, 255, 255, ${Math.min(1, pillEdge * 0.7)}), 0 5px 14px rgba(15, 23, 42, ${Math.min(0.5, pillOpacity * 0.5)})`,
                  }

                  return (
                    <>
                      {(pageLayoutSettings.showCategories !== false || isEditing) && (
                        <>
                          {/* 固定“全部”分类按钮 */}
                          <AllCategoryPill
                            isAllActive={isAllActive}
                            allPillStyle={allPillStyle}
                            onSelect={setSelectedCategory}
                            onContextMenu={handleGroupContextMenu}
                          />

                          {/* 可拖拽排序的自定义分组列表 */}
                          <SortableContext items={groups} strategy={horizontalListSortingStrategy}>
                            {groups.map((category) => (
                              <SortableGroupPill
                                key={category}
                                category={category}
                                selectedCategory={selectedCategory}
                                isEditing={isEditing}
                                groupsCount={groups.length}
                                onSelect={setSelectedCategory}
                                onRemove={confirmDeleteGroup}
                                onContextMenu={handleGroupContextMenu}
                                blur={pillBlur}
                                opacity={pillOpacity}
                                edgeHighlight={pillEdge}
                                color={pageLayoutSettings.groupColors?.[category] || ''}
                              />
                            ))}
                          </SortableContext>

                          {isEditing && (
                            <button
                              type="button"
                              className="category-add-button"
                              onClick={openAddGroupModal}
                              style={addBtnStyle}
                            >
                              + 新建分组
                            </button>
                          )}
                        </>
                      )}
                    </>
                  )
                })()}

                {/* 分类栏居中搜索框 (手机端自动隐藏) */}
                {pageLayoutSettings.showSearchBar && (
                  <SearchBar
                    defaultEngineId={pageLayoutSettings.defaultSearchEngine}
                    blur={pageLayoutSettings.searchBarBlur}
                    opacity={pageLayoutSettings.searchBarOpacity}
                    edgeHighlight={pageLayoutSettings.searchBarEdgeHighlight}
                  />
                )}
              </div>
            )}

            {/* 编辑模式下三大快捷功能悬浮独立卡片 */}
            {/* 编辑模式下三大快捷功能按键 */}
            {isEditing && (
              <div
                className="floating-edit-card"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '10px',
                  margin: '12px auto 0',
                  width: 'fit-content',
                  maxWidth: 'calc(100vw - 32px)',
                  zIndex: 25,
                  flexWrap: 'wrap',
                }}
              >
                <button
                  type="button"
                  className="category-add-button"
                  onClick={handleFetchAllSiteFavicons}
                  style={{
                    background: 'rgba(34, 197, 94, 0.22)',
                    borderColor: 'rgba(34, 197, 94, 0.5)',
                    color: '#4ade80',
                    backdropFilter: 'blur(16px)',
                    WebkitBackdropFilter: 'blur(16px)',
                    boxShadow: '0 6px 16px rgba(15, 23, 42, 0.25)',
                  }}
                  title={`自动批量拉取 ${selectedCategory === '全部' ? '所有分组' : `【${selectedCategory}】分组`} 未设置图标网站的官方图标`}
                >
                  🌐 一键获取图标 ({selectedCategory})
                </button>
                <button
                  type="button"
                  className="category-add-button"
                  onClick={handleApplyColorPalette}
                  style={{
                    background: 'rgba(168, 85, 247, 0.24)',
                    borderColor: 'rgba(168, 85, 247, 0.6)',
                    color: '#c084fc',
                    fontWeight: 600,
                    backdropFilter: 'blur(16px)',
                    WebkitBackdropFilter: 'blur(16px)',
                    boxShadow: '0 6px 16px rgba(15, 23, 42, 0.25)',
                  }}
                  title={`点击切换 ${selectedCategory === '全部' ? '所有分组' : `【${selectedCategory}】分组`} 卡片配色方案（马卡龙、莫兰蒂等）`}
                >
                  🎨 一键配色 ({COLOR_PALETTES[currentPaletteIndex].name} - {selectedCategory})
                </button>
                <button
                  type="button"
                  className="category-add-button"
                  onClick={handleClearAllCardColors}
                  style={{
                    background: 'rgba(255, 255, 255, 0.16)',
                    borderColor: 'rgba(255, 255, 255, 0.38)',
                    color: '#e2e8f0',
                    fontWeight: 600,
                    backdropFilter: 'blur(16px)',
                    WebkitBackdropFilter: 'blur(16px)',
                    boxShadow: '0 6px 16px rgba(15, 23, 42, 0.25)',
                  }}
                  title={`一键清除 ${selectedCategory === '全部' ? '所有分组' : `【${selectedCategory}】分组`} 卡片自定义配色，恢复透亮风格`}
                >
                  💧 一键透明 ({selectedCategory})
                </button>

                <button
                  type="button"
                  className="category-add-button"
                  onClick={openAddCard}
                  style={{
                    background: 'rgba(56, 189, 248, 0.22)',
                    borderColor: 'rgba(56, 189, 248, 0.55)',
                    color: '#38bdf8',
                    fontWeight: 600,
                    backdropFilter: 'blur(16px)',
                    WebkitBackdropFilter: 'blur(16px)',
                    boxShadow: '0 6px 16px rgba(15, 23, 42, 0.25)',
                  }}
                  title="点击添加新站点卡片"
                >
                  ➕ 添加网站
                </button>
              </div>
            )}

            <div
              className="card-grid"
              style={{
                paddingLeft: `${pageLayoutSettings.cardGridPaddingX}px`,
                paddingRight: `${pageLayoutSettings.cardGridPaddingX}px`,
                paddingTop: `${pageLayoutSettings.cardGridPaddingTop}px`,
                gridTemplateColumns: `repeat(${pageLayoutSettings.cardsPerRow}, minmax(0, 1fr))`,
                gridAutoRows: `${pageLayoutSettings.cardHeight}px`,
                gap: `${pageLayoutSettings.cardGapY}px ${pageLayoutSettings.cardGapX}px`,
              }}
            >
              <SortableContext items={filteredCards.map((card) => card.id)} strategy={rectSortingStrategy}>
                {filteredCards.map((card) => (
                  <SortableGlassCard
                    key={card.id}
                    card={card}
                    normalSettings={normalSettings}
                    isEditing={isEditing}
                    hideCardDescription={pageLayoutSettings.hideCardDescription}
                    onRemove={removeCard}
                    onEdit={openEditCard}
                    onContextMenu={handleCardContextMenu}
                  />
                ))}
              </SortableContext>
              {filteredCards.length === 0 && !isEditing && (
                <div className="empty-state">
                  <h3>这个分组还没有网站</h3>
                  <p>切换其他分组，或在编辑模式下添加一个网站。</p>
                </div>
              )}
            </div>
            <footer className="footer" style={{ textAlign: 'center', padding: '32px 0 16px', color: 'rgba(226, 232, 240, 0.45)', fontSize: '0.8rem', fontWeight: 500, letterSpacing: '0.02em' }}>
              Powered By kuangru52
            </footer>
          </main>
        </div>

        <SiteModal
          isOpen={showForm}
          editingCardId={editingCardId}
          form={form}
          groups={groups}
          storedIcons={storedIcons}
          cards={cards}
          onFormChange={setForm}
          onClose={() => setShowForm(false)}
          onSave={saveCard}
          onIconFileChange={handleIconFileChange}
        />

        <GroupModal
          isOpen={showGroupForm}
          editingGroup={editingGroup}
          newGroupName={newGroupName}
          groupColor={groupColorDraft}
          groups={groups}
          onGroupNameChange={setNewGroupName}
          onGroupColorChange={setGroupColorDraft}
          onClose={() => {
            setShowGroupForm(false)
            setEditingGroup(null)
          }}
          onSave={handleSaveGroup}
        />

        {/* 分组右键快捷菜单 */}
        {groupContextMenu && (
          <div
            className="context-menu-panel group-context-menu"
            style={{
              top: `${Math.max(10, Math.min(groupContextMenu.y, window.innerHeight - 100))}px`,
              left: `${Math.max(10, Math.min(groupContextMenu.x, window.innerWidth - 120))}px`,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="context-menu-header">
              分组：{groupContextMenu.category}
            </div>
            <button
              type="button"
              className="context-menu-item"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={() => {
                const cat = groupContextMenu.category
                setGroupContextMenu(null)
                openEditGroupModal(cat)
              }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: '#38bdf8' }}>
                <path d="M12 20h9"/>
                <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>
              </svg>
              <span>编辑</span>
            </button>

            {groupContextMenu.category !== '全部' && (
              <button
                type="button"
                className="context-menu-item danger"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => {
                  const cat = groupContextMenu.category
                  setGroupContextMenu(null)
                  confirmDeleteGroup(cat)
                }}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: '#ef4444' }}>
                  <polyline points="3 6 5 6 21 6"/>
                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
                </svg>
                <span>删除</span>
              </button>
            )}
          </div>
        )}

        {/* 编辑模式下的左侧无色高斯模糊动态滑动控制条 */}
        {isEditing && (
          <div
            className="mobile-side-scroll-strip"
            title="按住此处上下拖拽控制页面快速滚动"
            onPointerDown={(e) => {
              e.preventDefault()
              const target = e.currentTarget
              try {
                target.setPointerCapture(e.pointerId)
              } catch {}
              const startY = e.clientY
              const shell = appShellRef.current || document.documentElement || document.body
              const startScrollTop = shell.scrollTop || window.scrollY || document.documentElement.scrollTop

              const onPointerMove = (moveEvent: PointerEvent) => {
                const deltaY = moveEvent.clientY - startY
                const scrollFactor = 3.8
                const targetScroll = Math.max(0, startScrollTop + deltaY * scrollFactor)
                if (appShellRef.current) {
                  appShellRef.current.scrollTop = targetScroll
                }
                window.scrollTo(0, targetScroll)
                document.documentElement.scrollTop = targetScroll

                const shellEl = appShellRef.current || document.documentElement
                const scrollHeight = shellEl.scrollHeight || document.documentElement.scrollHeight
                const clientHeight = shellEl.clientHeight || window.innerHeight
                const maxScroll = Math.max(1, scrollHeight - clientHeight)
                setScrollProgress(Math.min(1, Math.max(0, targetScroll / maxScroll)))
              }

              const onPointerUp = (upEvent: PointerEvent) => {
                try {
                  target.releasePointerCapture(upEvent.pointerId)
                } catch {}
                window.removeEventListener('pointermove', onPointerMove)
                window.removeEventListener('pointerup', onPointerUp)
              }

              window.addEventListener('pointermove', onPointerMove)
              window.addEventListener('pointerup', onPointerUp)
            }}
            style={{
              position: 'fixed',
              left: '6px',
              top: '50%',
              transform: 'translateY(-50%)',
              width: '26px',
              height: '160px',
              borderRadius: '14px',
              background: 'rgba(255, 255, 255, 0.08)',
              backdropFilter: 'blur(24px)',
              WebkitBackdropFilter: 'blur(24px)',
              border: '1px solid rgba(255, 255, 255, 0.28)',
              boxShadow: '0 8px 32px rgba(0, 0, 0, 0.25), inset 0 1px 1px rgba(255, 255, 255, 0.4)',
              zIndex: 2500,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '10px 0',
              cursor: 'ns-resize',
              userSelect: 'none',
              touchAction: 'none',
            }}
          >
            <span style={{ fontSize: '9px', color: 'rgba(255, 255, 255, 0.85)', fontWeight: 'bold' }}>▲</span>
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '4px',
                alignItems: 'center',
                transform: `translateY(${(scrollProgress - 0.5) * 80}px)`,
                transition: 'transform 0.08s ease-out',
              }}
            >
              <div style={{ width: '12px', height: '3px', background: 'rgba(255, 255, 255, 0.75)', borderRadius: '2px' }} />
              <div style={{ width: '12px', height: '3px', background: 'rgba(255, 255, 255, 0.75)', borderRadius: '2px' }} />
              <div style={{ width: '12px', height: '3px', background: 'rgba(255, 255, 255, 0.75)', borderRadius: '2px' }} />
            </div>
            <span style={{ fontSize: '9px', color: 'rgba(255, 255, 255, 0.85)', fontWeight: 'bold' }}>▼</span>
          </div>
        )}

        {/* 卡片右键快捷菜单 */}
        {cardContextMenu && (
          <div
            className="context-menu-panel card-context-menu"
            style={{
              top: `${Math.max(10, Math.min(cardContextMenu.y, window.innerHeight - 100))}px`,
              left: `${Math.max(10, Math.min(cardContextMenu.x, window.innerWidth - 120))}px`,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="context-menu-header">
              卡片：{cardContextMenu.card.title}
            </div>
            <button
              type="button"
              className="context-menu-item"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.preventDefault()
                e.stopPropagation()
                const cardToEdit = cardContextMenu.card
                setCardContextMenu(null)
                openEditCard(cardToEdit)
              }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: '#38bdf8' }}>
                <path d="M12 20h9"/>
                <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>
              </svg>
              <span>编辑</span>
            </button>

            <button
              type="button"
              className="context-menu-item danger"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.preventDefault()
                e.stopPropagation()
                const cardToDelete = cardContextMenu.card
                setCardContextMenu(null)
                if (confirm(`确认删除卡片 "${cardToDelete.title}"？`)) {
                  removeCard(cardToDelete.id)
                }
              }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: '#ef4444' }}>
                <polyline points="3 6 5 6 21 6"/>
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
              </svg>
              <span>删除</span>
            </button>
          </div>
        )}

      {showSettings && createPortal(
        <Suspense fallback={null}>
          <SettingsPanel
            showSettings={showSettings}
            settingsCategory={settingsCategory}
            onSettingsCategoryChange={setSettingsCategory}
            onClose={() => setShowSettings(false)}
            pageLayoutSettings={pageLayoutSettings}
            onPageLayoutSettingsChange={setPageLayoutSettings}
            wallpaperSettings={wallpaperSettings}
            onWallpaperSettingsChange={setWallpaperSettings}
            intervalDraft={intervalDraft}
            onIntervalDraftChange={setIntervalDraft}
            commitWallpaperInterval={commitWallpaperInterval}
            localWallpapers={localWallpapers}
            handleWallpaperFiles={handleWallpaperFiles}
            clearLocalWallpapers={clearLocalWallpapers}
            bingRefreshKey={bingRefreshKey}
            onRefreshBing={() => setBingRefreshKey((prev) => prev + 1)}
            isBingLoading={isBingLoading}
            bingWallpaperError={bingWallpaperError}
            bingWallpaper={bingWallpaper}
            selectedWallpaperUrls={selectedWallpaperUrls}
            onToggleSelectWallpaper={handleToggleSelectWallpaper}
            wallpaperSelectionMode={wallpaperSelectionMode}
            onWallpaperSelectionModeChange={handleWallpaperSelectionModeChange}
            normalSettings={normalSettings}
            updateNormalGlass={updateNormalGlass}
            currentWallpaper={resolvedWallpaper}
            credentials={credentials}
            currentUser={{ username: 'admin', isAdmin: true }}
            onLogout={() => {
              localStorage.removeItem('liquid-nav-auth')
              localStorage.removeItem('liquid-nav-current-user')
              setIsAuthenticated(false)
              setShowSettings(false)
            }}
            cards={cards}
            groups={groups}
            storedIcons={storedIcons}
            onRestoreData={(data) => {
              let restoredGroups = data.groups && Array.isArray(data.groups) && data.groups.length > 0 ? [...data.groups] : [...groups]

              if (data.cards && Array.isArray(data.cards)) {
                // 恢复数据时：若卡片原本的分组不存在，系统自动创建补全该分组，绝不丢卡、丢分类！
                data.cards.forEach((c: SiteCard) => {
                  const cat = c.category?.trim()
                  if (cat && cat !== '全部' && !restoredGroups.includes(cat)) {
                    restoredGroups.push(cat)
                  }
                })
                setCards(data.cards)
              }

              setGroups(restoredGroups)

              if (data.normalSettings) setNormalSettings(data.normalSettings)
              if (data.pageLayoutSettings) setPageLayoutSettings(data.pageLayoutSettings)
              if (data.wallpaperSettings) setWallpaperSettings(data.wallpaperSettings)
              if (data.localWallpapers) setLocalWallpapers(data.localWallpapers)
              if (data.storedIcons) setStoredIcons(data.storedIcons)
              if (data.selectedWallpaperUrls) setSelectedWallpaperUrls(data.selectedWallpaperUrls)
            }}
            onSyncData={handleSyncData}
            onDeleteWallpaper={(index) => setLocalWallpapers((prev) => prev.filter((_, i) => i !== index))}
            onResetCardIcon={(cardId) =>
              setCards((prev) =>
                prev.map((c) => (c.id === cardId ? { ...c, icon: c.title.slice(0, 2) } : c))
              )
            }
            onBatchUploadIcons={handleBatchUploadIcons}
            onDeleteStoredIcon={handleDeleteStoredIcon}
          />
        </Suspense>,
        document.body,
      )}
        <DragOverlay dropAnimation={{ duration: 180, easing: 'cubic-bezier(0.18, 0.67, 0.6, 1.22)' }}>
          {(() => {
            if (!activeDragId) return null

            if (groups.includes(activeDragId)) {
              const pillBlur = pageLayoutSettings.searchBarBlur ?? 20
              const pillOpacity = pageLayoutSettings.searchBarOpacity ?? 0.45
              const pillEdge = pageLayoutSettings.searchBarEdgeHighlight ?? 0.28
              return (
                <button
                  type="button"
                  className="category-pill active"
                  style={{
                    backdropFilter: pillBlur > 0 ? `blur(${pillBlur}px) saturate(160%)` : 'none',
                    WebkitBackdropFilter: pillBlur > 0 ? `blur(${pillBlur}px) saturate(160%)` : 'none',
                    background: `linear-gradient(135deg, rgba(191, 219, 254, ${Math.min(0.85, pillOpacity + 0.15)}), rgba(255, 255, 255, ${Math.min(0.5, pillOpacity * 0.6)}))`,
                    border: `1px solid rgba(255, 255, 255, ${Math.min(1, pillEdge + 0.35)})`,
                    boxShadow: `0 8px 24px rgba(15, 23, 42, 0.35)`,
                    padding: '6px 14px',
                    borderRadius: '999px',
                    color: '#fff',
                    fontWeight: 600,
                    cursor: 'grabbing',
                  }}
                >
                  {activeDragId}
                </button>
              )
            }

            const activeCard = cards.find((c) => c.id === activeDragId)
            if (!activeCard) return null

            const getCardBg = () => {
              if (!activeCard.accent) return `rgba(15, 23, 42, ${Math.max(0.35, normalSettings.opacity * 0.9)})`
              if (activeCard.accent.startsWith('#')) {
                const alphaHex = Math.round(Math.max(0.25, normalSettings.opacity * 0.8) * 255).toString(16).padStart(2, '0')
                return `${activeCard.accent}${alphaHex}`
              }
              return activeCard.accent
            }

            if (isShrunkAbove) {
              const grabX = dragGrabOffsetRef.current.x
              const grabY = dragGrabOffsetRef.current.y
              const shiftX = Math.round(grabX - 21)
              const shiftY = Math.round(grabY - 21)

              return (
                <div
                  style={{
                    width: '42px',
                    height: '42px',
                    borderRadius: '50%',
                    backgroundColor: getCardBg(),
                    backdropFilter: normalSettings.blur > 0 ? `blur(${normalSettings.blur}px)` : 'none',
                    WebkitBackdropFilter: normalSettings.blur > 0 ? `blur(${normalSettings.blur}px)` : 'none',
                    border: activeCard.accent
                      ? `2px solid ${activeCard.accent.startsWith('#') ? activeCard.accent : activeCard.accent}`
                      : `2px solid rgba(255, 255, 255, 0.85)`,
                    boxShadow: '0 12px 30px rgba(0, 0, 0, 0.45), 0 0 16px rgba(56, 189, 248, 0.6)',
                    display: 'grid',
                    placeItems: 'center',
                    cursor: 'grabbing',
                    transition: 'all 0.18s cubic-bezier(0.2, 0.8, 0.2, 1)',
                    transform: `translate(${shiftX}px, ${shiftY}px) scale(1.15)`,
                    overflow: 'hidden',
                  }}
                >
                  <div style={{ width: '24px', height: '24px', display: 'grid', placeItems: 'center', color: '#38bdf8' }}>
                    {/^https?:\/\//i.test(activeCard.icon) || /^data:image\//i.test(activeCard.icon) || /^blob:/i.test(activeCard.icon) || activeCard.icon.startsWith('/data/') ? (
                      <img src={activeCard.icon} alt={activeCard.title} style={{ width: '100%', height: '100%', objectFit: 'contain', borderRadius: '4px' }} />
                    ) : (
                      <span style={{ fontSize: '13px', fontWeight: 800 }}>{activeCard.icon || activeCard.title.slice(0, 2)}</span>
                    )}
                  </div>
                </div>
              )
            }

            return (
              <div
                style={{
                  width: `${pageLayoutSettings.cardHeight * 2.8}px`,
                  minWidth: '180px',
                  height: `${pageLayoutSettings.cardHeight}px`,
                  borderRadius: `${normalSettings.cornerRadius}px`,
                  backgroundColor: getCardBg(),
                  backdropFilter: normalSettings.blur > 0 ? `blur(${normalSettings.blur}px)` : 'none',
                  WebkitBackdropFilter: normalSettings.blur > 0 ? `blur(${normalSettings.blur}px)` : 'none',
                  border: activeCard.accent
                    ? `1px solid ${activeCard.accent.startsWith('#') ? `${activeCard.accent}90` : activeCard.accent}`
                    : `1px solid rgba(255, 255, 255, 0.4)`,
                  boxShadow: '0 16px 40px rgba(0, 0, 0, 0.45), 0 0 20px rgba(56, 189, 248, 0.3)',
                  display: 'flex',
                  alignItems: 'center',
                  padding: '0 12px',
                  gap: '10px',
                  cursor: 'grabbing',
                  transition: 'all 0.2s cubic-bezier(0.2, 0.8, 0.2, 1)',
                  pointerEvents: 'none',
                }}
              >
                <div style={{ width: '28px', height: '28px', flexShrink: 0, display: 'grid', placeItems: 'center', color: '#38bdf8' }}>
                  {/^https?:\/\//i.test(activeCard.icon) || /^data:image\//i.test(activeCard.icon) || /^blob:/i.test(activeCard.icon) || activeCard.icon.startsWith('/data/') ? (
                    <img src={activeCard.icon} alt={activeCard.title} style={{ width: '100%', height: '100%', objectFit: 'contain', borderRadius: '4px' }} />
                  ) : (
                    <span style={{ fontSize: '14px', fontWeight: 800 }}>{activeCard.icon || activeCard.title.slice(0, 2)}</span>
                  )}
                </div>
                <div style={{ overflow: 'hidden' }}>
                  <h4 style={{ margin: 0, fontSize: '0.88rem', fontWeight: 600, color: '#f8fafc', whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflow: 'hidden' }}>
                    {activeCard.title}
                  </h4>
                  {!pageLayoutSettings.hideCardDescription && activeCard.description && (
                    <p style={{ margin: '2px 0 0', fontSize: '0.72rem', color: 'rgba(226, 232, 240, 0.65)', whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflow: 'hidden' }}>
                      {activeCard.description}
                    </p>
                  )}
                </div>
              </div>
            )
          })()}
        </DragOverlay>
      </DndContext>
    </div>
  )
}

export default App
