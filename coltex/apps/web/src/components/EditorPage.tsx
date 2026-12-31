// LaTeX Workspace · 2026-12-20 · Author workspace and separate proof review.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  BookOpen,
  ChevronDown,
  CircleAlert,
  Code2,
  Columns2,
  CloudCheck,
  CloudOff,
  LocateFixed,
  Download,
  Eraser,
  ExternalLink,
  FileImage,
  FileText,
  FolderTree,
  PanelRightOpen,
  Keyboard,
  Library,
  Layers,
  Search,
  History as HistoryIcon, // i18n-ignore
  Settings2,
  MessageSquareText,
  MessagesSquare,
  PenLine,
  Play,
  ScrollText,
  UserPlus,
  X,
  type LucideIcon,
} from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import {
  OUTPUT,
  type CompileResult,
  type FileEntry,
  type LinkedFile,
  type ProjectMember,
  type ProjectMeta,
  type ProjectSummary,
  type ProjectRole,
} from '@coltex/shared'
import type { Annotation, VisualOptions } from '@coltex/latex-language'
import { loadPdfFigure } from '../lib/pdf-figures.ts'
import { AuthorPanes } from './AuthorPanes.tsx'
import { preference, remember, switchWithArrows, useAuthorView, type PdfLayout } from './author-view.ts'
import './author.css'
import { api } from '../lib/api.ts'
import type { SessionUser } from '../lib/auth.ts'
import { collabUser, useCollabDoc, useCollabSocket, useProjectPresence, type Peer } from '../lib/collab.ts'
import { useChat } from '../lib/chat.ts'
import { useCompileSettings } from '../lib/compile-settings.ts'
import { setOnScreen } from '../lib/notifications.ts'
import { useProjectMetadata } from '../lib/use-project-metadata.ts'
import { PING_TIMEOUT_MS, openPdfWindow, pdfChannel, type EditorMessage, type PdfWindowMessage } from '../lib/pdf-window.ts'
import { ChatPanel } from './ChatPanel.tsx'
import { WritingAssistant } from './WritingAssistant.tsx'
import { DraftPanel } from './DraftPanel.tsx'
import { DesktopTasks } from './DesktopTasks.tsx'
import { CompareDrafts } from './CompareDrafts.tsx'
import { versionKey, versionTitle } from './drafts.ts'
import { EditorToolbar } from './EditorToolbar.tsx'
import { SymbolPalette } from './SymbolPalette.tsx'
import { CodeEditor, languageFor, type CodeEditorHandle } from './CodeEditor.tsx'
import { FileTree } from './FileTree.tsx'
import { FigureModal } from '../figure-modal/figure-modal.tsx'
import { OutlinePane } from '../outline/outline-pane.tsx'
import { Breadcrumbs } from '../outline/breadcrumbs.tsx'
import { EditorContextMenu } from './EditorContextMenu.tsx'
import { LinkedFileDialog } from './LinkedFileDialog.tsx'
import { setEditorAccount, useEditorSettings } from '../lib/editor-settings.ts'
import { COMPACT_QUERY, NARROW_QUERY, useMediaQuery } from '../lib/use-media-query.ts'
import { SearchPanel } from '../search/search-panel.tsx'
import { ReferencesPanel } from '../references/references-panel.tsx'
import { useGuide } from './WorkspaceGuide.tsx'
import { ShortcutsDialog } from './ShortcutsDialog.tsx'
import { HistoryView } from './HistoryView.tsx'
import { openConvert } from './ConvertDialog.tsx'
import { ShareDialog } from './ShareDialog.tsx'
import { WordCountDialog } from './WordCountDialog.tsx'
import { ProjectName } from './project-name.tsx'
import { openCopyProject } from './shell/project-dialogs.tsx'
import { spellLanguageOptions, useHunspell, useLearnedWords } from '../spelling/index.ts'
import { LogPanel } from './LogPanel.tsx'
import { ProjectSettingsDialog } from './ProjectSettingsDialog.tsx'
import { PdfViewer, type PdfViewerHandle } from './PdfViewer.tsx'
import { Logo, LogoMark } from './brand.tsx'
import { confirmDialog } from './confirm.tsx'
import { Badge } from './ui/badge.tsx'
import { Button } from './ui/button.tsx'
import { ButtonGroup } from './ui/button-group.tsx'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from './ui/dropdown-menu.tsx'
import { usePanelRef, type PanelProps } from 'react-resizable-panels'
import { toast } from 'sonner'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from './ui/resizable.tsx'
import { Spinner } from './ui/spinner.tsx'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip.tsx'
import { initials } from '../lib/format.ts'
import { cn } from '../lib/utils.ts'
import { getLocale, t, tk, translateServerMessage } from '../lib/i18n.ts'

/** The open text file; `docId` identifies its collaborative session and survives renames. */
type OpenDoc = { path: string; docId: string }

const IMAGE_EXT = /\.(png|jpe?g|gif|svg|webp)$/i
/** Graphics files the visual editor previews, tried in this order when \includegraphics omits the extension. */
const FIGURE_EXTENSIONS = ['pdf', 'png', 'jpg', 'jpeg', 'gif', 'svg', 'webp']

/** Auto compile: build this long after the last edit… */
const AUTO_COMPILE_DELAY_MS = 2000
/** …but no later than this after the first one, while typing goes on. */
const AUTO_COMPILE_MAX_WAIT_MS = 8000
const isInside = (p: string, dir: string) => p === dir || p.startsWith(`${dir}/`)
const joinPath = (dir: string, name: string) => (dir ? `${dir}/${name}` : name)

export function EditorPage({ projectId, user }: { projectId: string; user: SessionUser }) {
  const [project, setProject] = useState<ProjectMeta>()
  const title = project && versionTitle(project)
  useEffect(() => {
    const previous = document.title
    if (title) document.title = title + ' – LaTeX Workspace'
    return () => { document.title = previous }
  }, [title])
  useEffect(() => {
    if (project?.draft) remember(versionKey(user.id, project.draft.group), projectId)
  }, [project?.draft?.group, projectId, user.id])
  const [role, setRole] = useState<ProjectRole>('viewer')
  const guide = useGuide()
  const [sharing, setSharing] = useState(false)
  const [writingOpen, setWritingOpen] = useState(false)
  const [taskView, setTaskView] = useState<'new' | 'history'>()
  useEffect(() => setTaskView(undefined), [projectId])
  const [comparison, setComparison] = useState<{ target: string; versions: ProjectSummary[]; ids?: string[]; path?: string }>()
  async function compareTasks(ids: string[], path: string) {
    try {
      const items = await api.listProjects()
      const group = items.find(p => p.id === projectId)?.draft?.group
      const versions = items.filter(p => group && p.draft?.group === group && p.ownerId === user.id &&
        !p.trashed && !p.archived && p.role === 'owner' && (p.id === projectId || ids.includes(p.id)))
      if (!ids.length || versions.length !== ids.length + 1) throw new Error('Unavailable')
      setTaskView(undefined)
      setComparison({ target: projectId, versions, ids, path })
    } catch {
      toast.error(zh ? '無法讀取版本，請確認仍有權限並重新整理。' : 'Check your access and refresh the draft list.')
    }
  }
  useEffect(() => setComparison(undefined), [projectId])
  const [wordCountOpen, setWordCountOpen] = useState(false)
  const [files, setFiles] = useState<FileEntry[]>([])
  const [folders, setFolders] = useState<string[]>([])
  const [doc, setDoc] = useState<OpenDoc>()
  /** A binary file shown in the centre pane instead of the editor. */
  const [binaryPath, setBinaryPath] = useState<string>()
  const [compiling, setCompiling] = useState(false)
  const [result, setResult] = useState<CompileResult>()
  /** The latest build that produced a PDF: a failed build (e.g. stopped at the first error) keeps the last PDF on screen. */
  const [pdfBuild, setPdfBuild] = useState<CompileResult>()
  const narrow = useMediaQuery(NARROW_QUERY)
  const compact = useMediaQuery(COMPACT_QUERY)
  const smallControls = useMediaQuery('(max-width: 360px)')
  const { project: viewKey, visualMode, changeVisualMode, layoutPref, changeLayout, reveal } = useAuthorView(user.id, projectId, narrow)
  useLayoutEffect(() => setEditorAccount(user.id), [user.id])
  const [compileSettings, setCompileSettings] = useCompileSettings(viewKey)
  const compileSettingsRef = useRef(compileSettings)
  compileSettingsRef.current = compileSettings
  const [showLogs, setShowLogs] = useState(false)
  const [error, setError] = useState<string>()
  const sidePanel = usePanelRef()
  const [sideWidth] = useState(() => {
    const width = Number(preference(`${viewKey}:side`))
    return Number.isFinite(width) && width >= 240 ? width : 270
  })
  const [desktopSide, setDesktopSide] = useState<SidePanel | null>('files')
  const [mobileSide, setMobileSide] = useState<SidePanel | null>(null)
  const side = compact ? mobileSide : desktopSide
  const setSide = compact ? setMobileSide : setDesktopSide
  /** What Ctrl/Cmd+F hands to the Search panel: the selected text (n makes each press a new request). */
  const [searchSeed, setSearchSeed] = useState<{ text: string; n: number }>()
  const openSearch = useCallback((text = '') => {
    setSearchSeed(s => ({ text, n: (s?.n ?? 0) + 1 }))
    setSide('search')
  }, [setSide])
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const chatOpen = side === 'chat'

  const { metadata, updateContent, findLabel, bibSources } = useProjectMetadata(projectId, files)
  const learnedWords = useLearnedWords()
  const hunspell = useHunspell(project?.spellCheckLanguage, learnedWords)
  const editor = useRef<CodeEditorHandle>(null)
  /** The same handle as state, so the toolbar re-renders when the editor (re)mounts. */
  const [editorHandle, setEditorHandle] = useState<CodeEditorHandle | null>(null)
  const setEditorRef = useCallback((h: CodeEditorHandle | null) => {
    editor.current = h
    setEditorHandle(h)
  }, [])
  const [symbolsOpen, setSymbolsOpen] = useState(false)
  const pdf = useRef<PdfViewerHandle>(null)
  const pendingJump = useRef<number>(null)
  /** A range to select once the target document's editor is ready (project search). */
  const pendingRange = useRef<{ from: number; to: number }>(null)

  const me = useMemo(() => collabUser(user), [user])
  const socket = useCollabSocket()
  const { peers, treeVersion, chatVersion, connected } = useProjectPresence(socket, projectId, me, doc?.path ?? binaryPath)
  const chat = useChat(projectId, chatVersion, user.id, chatOpen)
  const { doc: session, unsynced, failed } = useCollabDoc(socket, projectId, doc?.docId, me)

  // useCollabDoc unsubscribes in an effect. Never mount the previous text under the next file's ID.
  const shared = session?.provider.configuration.name === `${projectId}/${doc?.docId}` ? session : undefined
  useEffect(() => {
    if (doc) remember(`${viewKey}:document`, doc.docId)
  }, [doc, viewKey])

  const refresh = useCallback(async () => {
    const data = await api.getProject(projectId)
    setProject(data.project)
    setRole(data.role)
    setFiles(data.files)
    setFolders(data.folders)
    // Follow the open document if someone renamed or moved it; drop it if it was deleted.
    setDoc(current => {
      if (!current) return current
      const now = data.docs.find(d => d.id === current.docId)
      if (!now) {
        setError(`“${current.path}” was deleted.`)
        return undefined
      }
      return now.path === current.path ? current : { ...current, path: now.path }
    })
    return data
  }, [projectId])

  const open = useCallback(
    async (path: string, line?: number, binary = false) => {
      if (binary) {
        setDoc(undefined)
        setBinaryPath(path)
        return
      }
      setBinaryPath(undefined)
      if (doc?.path === path) {
        if (line) editor.current?.goToLine(line)
        return
      }
      const { docId } = await api.resolveDoc(projectId, path)
      pendingJump.current = line ?? null
      setDoc({ path, docId })
    },
    [doc?.path, projectId],
  )

  /** Run a file-tree action, surfacing failures in the error banner. */
  const run = async (action: () => Promise<void>) => {
    setError(undefined)
    try {
      await action()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  useEffect(() => {
    refresh()
      .then(data => {
        // Like Overleaf, build on open so the PDF is there straight away.
        void compileRef.current({ auto: true })
        const lastDocId = preference(`${viewKey}:document`)
        const lastDoc = data.docs.find(d => d.id === lastDocId)
        return open(lastDoc?.path ?? data.project.rootFile)
      })
      .catch(e => setError((e as Error).message))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId])

  // Someone changed the file tree (create, rename, move, delete, upload): reload it.
  useEffect(() => {
    if (treeVersion === 0) return
    refresh().catch(e => setError((e as Error).message))
    scheduleAutoCompile()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [treeVersion, refresh])

  const [members, setMembers] = useState<ProjectMember[]>([])
  useEffect(() => {
    if (chatOpen) api.listMembers(projectId).then(setMembers, () => {})
  }, [projectId, chatOpen])

  // Apply a jump requested before the target document's editor was ready.
  useEffect(() => {
    if (shared && pendingJump.current) {
      editor.current?.goToLine(pendingJump.current)
      pendingJump.current = null
    }
    if (shared && pendingRange.current) {
      const { from, to } = pendingRange.current
      editor.current?.selectRange(from, to)
      pendingRange.current = null
    }
  }, [shared])

  /** Open a text file with a range selected (a project search result). */
  const openRange = useCallback(
    async (path: string, from: number, to: number) => {
      setBinaryPath(undefined)
      if (doc?.path === path) {
        editor.current?.selectRange(from, to)
        return
      }
      const { docId } = await api.resolveDoc(projectId, path)
      pendingJump.current = null
      pendingRange.current = { from, to }
      setDoc({ path, docId })
    },
    [doc?.path, projectId],
  )

  // Ctrl/Cmd+Shift+F: search the project.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        openSearch(window.getSelection()?.toString() ?? '')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openSearch])

  // Edits are sent continuously; only warn while some haven't reached the server.
  useEffect(() => {
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (unsynced > 0) e.preventDefault()
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [unsynced])

  /** The last text seen per document, so opening a file doesn't count as an edit. */
  const lastText = useRef(new Map<string, string>())
  const onChange = (content: string) => {
    if (!doc) return
    updateContent(doc.path, content)
    const before = lastText.current.get(doc.docId)
    lastText.current.set(doc.docId, content)
    // Anyone's edit counts (remote changes arrive here too), so a viewer's PDF follows the authors.
    if (before !== undefined && before !== content) scheduleAutoCompile()
  }

  const showBuild = (r: CompileResult) => {
    setResult(r)
    if (r.outputFiles.includes(OUTPUT.pdf)) setPdfBuild(r)
  }

  const compilingRef = useRef(false)
  /** Auto compile asked for a build while one was running: build again when it ends. */
  const autoPending = useRef(false)
  const autoTimer = useRef<number>(undefined)
  const autoSince = useRef(0)

  /**
   * Builds when typing pauses, or at least every AUTO_COMPILE_MAX_WAIT_MS while
   * it goes on. The server folds concurrent requests into one build per project.
   */
  const scheduleAutoCompile = useCallback(() => {
    if (!compileSettingsRef.current.autoCompile) return
    const now = Date.now()
    if (!autoSince.current) autoSince.current = now
    window.clearTimeout(autoTimer.current)
    const delay = Math.max(0, Math.min(AUTO_COMPILE_DELAY_MS, autoSince.current + AUTO_COMPILE_MAX_WAIT_MS - now))
    autoTimer.current = window.setTimeout(() => {
      autoSince.current = 0
      void compileRef.current({ auto: true })
    }, delay)
  }, [])
  useEffect(() => () => window.clearTimeout(autoTimer.current), [])

  /** `auto` builds (auto compile, opening the project) don't pull the logs over the PDF. */
  const compile = useCallback(
    async ({ clean = false, auto = false }: { clean?: boolean; auto?: boolean } = {}): Promise<CompileResult | undefined> => {
      if (compilingRef.current) {
        if (auto) autoPending.current = true
        return
      }
      compilingRef.current = true
      setCompiling(true)
      if (!auto) setError(undefined)
      try {
        const { draft, stopOnFirstError } = compileSettingsRef.current
        const r = await api.compile(projectId, { clean, draft, stopOnFirstError })
        showBuild(r)
        if (r.status !== 'success' && !auto) {
          if (layoutRef.current === 'editor' && !pdfDetachedRef.current) reveal('pdf')
          setShowLogs(true)
        }
        return r
      } catch (e) {
        setError((e as Error).message)
      } finally {
        compilingRef.current = false
        setCompiling(false)
        if (autoPending.current) {
          autoPending.current = false
          scheduleAutoCompile()
        }
      }
    },
    [projectId, scheduleAutoCompile],
  )
  const compileRef = useRef(compile)
  compileRef.current = compile

  /** SyncTeX: show the editor's cursor position in the PDF (here, or in the PDF window). */
  const syncToPdf = async () => {
    const cursor = editor.current?.getCursor()
    if (!pdfBuild || !doc || !cursor) return
    try {
      const { positions } = await api.synctexToPdf(projectId, pdfBuild.buildId, { file: doc.path, ...cursor })
      if (positions.length === 0) setError(`No PDF location found for ${doc.path}:${cursor.line}`)
      else if (pdfDetachedRef.current) {
        pdfWindowSend({ type: 'positions', positions })
      } else {
        setShowLogs(false)
        if (layoutRef.current === 'editor') {
          // The PDF is hidden: show it, and scroll once it has its size again.
          reveal('pdf')
          window.setTimeout(() => pdf.current?.showPositions(positions), 200)
        } else pdf.current?.showPositions(positions)
      }
    } catch (e) {
      setError((e as Error).message)
    }
  }

  /** SyncTeX: jump from a point in the PDF to the source line. */
  const syncToCode = async (pos: { page: number; h: number; v: number }) => {
    if (!pdfBuild) return
    try {
      const { position } = await api.synctexToCode(projectId, pdfBuild.buildId, pos)
      if (position) {
        if (layoutRef.current === 'pdf') reveal('editor')
        await open(position.file, position.line)
      }
    } catch (e) {
      setError((e as Error).message)
    }
  }

  // ---- Linked files (from another project or a URL) ----
  const [linked, setLinked] = useState<Map<string, LinkedFile>>(new Map())
  const [linkDir, setLinkDir] = useState<string>()
  const filePaths = files.map(f => f.path).join('\n')
  const loadLinked = useCallback(
    () =>
      api.listLinkedFiles(projectId).then(
        list => setLinked(new Map(list.map(l => [l.path, l]))),
        () => {},
      ),
    [projectId],
  )
  // Again whenever files come or go (renames, deletes, a new link).
  useEffect(() => void loadLinked(), [loadLinked, filePaths])
  const refreshLinked = (path: string) =>
    run(async () => {
      const id = toast.loading(t('Refreshing “{path}”…', { path }))
      try {
        await api.refreshLinkedFile(projectId, path)
        toast.success(t('Refreshed “{path}”', { path }), { id })
      } catch (e) {
        toast.dismiss(id)
        throw e
      }
      await refresh()
      await loadLinked()
    })

  // ---- The PDF in a window of its own (lib/pdf-window.ts) ----
  const [pdfDetached, setPdfDetached] = useState(false)
  const pdfDetachedRef = useRef(false)
  pdfDetachedRef.current = pdfDetached
  const layout: PdfLayout = pdfDetached ? 'editor' : layoutPref
  const layoutRef = useRef(layout)
  layoutRef.current = layout
  const pdfChannelRef = useRef<BroadcastChannel>(null)
  const pdfWindowSend = (message: EditorMessage) => pdfChannelRef.current?.postMessage(message)
  /** What the PDF window asks for, with this render's state. */
  const pdfWindowActions = useRef({ compile, syncToPdf, syncToCode, open })
  pdfWindowActions.current = { compile, syncToPdf, syncToCode, open }
  const pdfWindowState = useRef<EditorMessage>(undefined)
  pdfWindowState.current = { type: 'state', name: title ?? '', result, pdfBuild, compiling, error }
  useEffect(() => {
    const ch = pdfChannel(projectId)
    pdfChannelRef.current = ch
    let lastPing = 0
    ch.onmessage = (e: MessageEvent<PdfWindowMessage>) => {
      const m = e.data
      const actions = pdfWindowActions.current
      if (m.type === 'bye') {
        lastPing = 0
        setPdfDetached(false)
        return
      }
      lastPing = Date.now()
      setPdfDetached(true)
      if (m.type === 'hello') ch.postMessage(pdfWindowState.current)
      else if (m.type === 'ping') ch.postMessage({ type: 'pong' } satisfies EditorMessage)
      else if (m.type === 'compile') void actions.compile()
      else if (m.type === 'sync-to-pdf') void actions.syncToPdf()
      else if (m.type === 'sync-to-code') void actions.syncToCode(m.pos)
      else if (m.type === 'open') void actions.open(m.file, m.line)
    }
    // A PDF window that closed without saying so (crash, killed) gives the pane back.
    const timer = window.setInterval(() => {
      if (lastPing && Date.now() - lastPing > PING_TIMEOUT_MS) {
        lastPing = 0
        setPdfDetached(false)
      }
    }, 1000)
    const closing = () => ch.postMessage({ type: 'closing' } satisfies EditorMessage)
    window.addEventListener('pagehide', closing)
    return () => {
      closing()
      window.removeEventListener('pagehide', closing)
      window.clearInterval(timer)
      ch.close()
      pdfChannelRef.current = null
    }
  }, [projectId])
  useEffect(() => {
    if (pdfDetached) pdfWindowSend(pdfWindowState.current!)
  }, [pdfDetached, title, result, pdfBuild, compiling, error])

  const createEntry = (type: 'file' | 'folder', path: string) =>
    run(async () => {
      if (type === 'folder') await api.createFolder(projectId, path)
      else await api.writeFile(projectId, path, '', { createOnly: true })
      await refresh()
      if (type === 'file') await open(path)
    })

  const moveEntry = (from: string, to: string) =>
    run(async () => {
      await api.move(projectId, from, to)
      // The open text document follows via its docId in refresh(); binary previews by path.
      if (binaryPath && isInside(binaryPath, from)) setBinaryPath(to + binaryPath.slice(from.length))
      await refresh()
    })

  const deleteEntry = async (path: string, type: 'file' | 'folder') => {
    const ok = await confirmDialog({
      title: type === 'folder' ? t('Delete the folder “{path}”?', { path }) : t('Delete “{path}”?', { path }),
      description:
        type === 'folder'
          ? t('Everything in it is deleted for all collaborators. Earlier versions stay in the history.')
          : t('The file is deleted for all collaborators. Earlier versions stay in the history.'),
      confirmLabel: t('Delete'),
      destructive: true,
    })
    if (!ok) return
    return run(async () => {
      if (type === 'folder') await api.deleteFolder(projectId, path)
      else await api.deleteFile(projectId, path)
      if (doc && isInside(doc.path, path)) setDoc(undefined)
      if (binaryPath && isInside(binaryPath, path)) setBinaryPath(undefined)
      await refresh()
    })
  }

  const uploadFiles = (dir: string, picked: File[]) =>
    run(async () => {
      const existing = new Set(files.map(f => f.path))
      for (const file of picked) {
        const target = joinPath(dir, file.name)
        if (
          existing.has(target) &&
          !(await confirmDialog({
            title: t('Replace “{path}”?', { path: target }),
            description: t('A file with this name already exists.'),
            confirmLabel: t('Replace'),
          }))
        ) {
          continue
        }
        await api.writeFile(projectId, target, file)
      }
      await refresh()
    })

  const update = async (patch: Partial<Pick<ProjectMeta, 'name' | 'rootFile' | 'engine' | 'spellCheckLanguage'>>) => {
    setProject(await api.updateProject(projectId, patch))
  }

  const pdfUrl = pdfBuild ? api.buildUrl(projectId, pdfBuild.buildId, OUTPUT.pdf) : undefined
  const logUrl =
    result && result.outputFiles.includes(OUTPUT.log) ? api.buildUrl(projectId, result.buildId, OUTPUT.log) : undefined
  const errorCount = result?.diagnostics.filter(d => d.level === 'error').length ?? 0
  /** The last build's log entries in the open file, for its editor's gutter (as in Overleaf). */
  const annotations = useMemo<Annotation[]>(() => {
    if (!result || !doc) return []
    const level = { error: 'error', warning: 'warning', typesetting: 'info' } as const
    return result.diagnostics.flatMap((d, entryIndex) =>
      d.line && d.file?.replace(/^\.\//, '') === doc.path
        ? [
            {
              row: d.line - 1,
              type: level[d.level],
              // The message stays English (it's LaTeX's); the plain-language hint is translated.
              text: d.hint ? `${d.message}\n\n${translateServerMessage(d.hint)}` : d.message,
              ruleId: d.ruleId,
              command: d.command,
              entryIndex,
            },
          ]
        : [],
    )
  }, [result, doc])
  const texFiles = files.filter(f => f.path.endsWith('.tex'))
  // Figures for the visual editor: paths as \includegraphics writes them, relative to the project root.
  const visualFiles = useMemo<VisualOptions>(() => {
    const paths = new Set(files.map(f => f.path))
    return {
      previewByPath: raw => {
        const path = raw.trim().replace(/^\.\//, '')
        // As written first, then with each graphics extension (\includegraphics may omit it).
        const candidates = [path, ...FIGURE_EXTENSIONS.map(ext => `${path}.${ext}`)]
        const found = candidates.find(c => paths.has(c))
        if (!found) return null
        return { url: api.fileUrl(projectId, found), extension: found.slice(found.lastIndexOf('.') + 1) }
      },
      loadPdf: loadPdfFigure,
      // From the visual editor's \input/\include and \ref tooltips.
      commandActions: {
        openFile: raw => {
          const path = raw.replace(/^\.\//, '')
          const found = [path, `${path}.tex`].find(c => paths.has(c))
          if (found) void run(() => open(found))
          else setError(`File not found: ${path}`)
        },
        openLabel: label => {
          const target = findLabel(label)
          if (target) void run(() => open(target.path, target.line))
        },
      },
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files, projectId, findLabel])
  // Names follow the interface language, which remounts the app when it changes.
  // The English variants come first: most papers here are written in English.
  const spellOptions = useMemo(() => {
    const all = spellLanguageOptions()
    return [...all.filter(l => l.code.startsWith('en_')), ...all.filter(l => !l.code.startsWith('en_'))]
  }, [])
  const canEdit = role === 'owner' || role === 'editor'
  const zh = getLocale() === 'zh-TW'
  const toggleVersions = () => {
    setHistoryOpen(false)
    setSide(v => v === 'versions' && !historyOpen ? null : 'versions')
  }
  const switchBlock = failed ? (zh ? '檔案同步失敗，請重新載入後再切換。' : 'Sync failed. Reload before switching.')
    : !connected ? (zh ? '連線中斷，重新連線後才能切換版本。' : 'Reconnect before switching versions.')
    : unsynced > 0 || (doc && !shared) ? t('Saving…') : undefined
  // Only author chat belongs in the collaborative draft. Proof comments live on snapshots.
  useEffect(() => {
    const openPanel = () => {
      const [path, query] = window.location.hash.split('?')
      if (path !== `#/project/${projectId}`) return
      const params = new URLSearchParams(query)
      if (params.has('desktop')) {
        window.history.replaceState(null, '', path)
        setWritingOpen(false)
        setComparison(undefined)
        setTaskView('history')
        return
      }
      if (!params.has('chat') && !params.has('versions')) return
      window.history.replaceState(null, '', path)
      setSide(params.has('chat') ? 'chat' : 'versions')
    }
    openPanel()
    window.addEventListener('hashchange', openPanel)
    return () => window.removeEventListener('hashchange', openPanel)
  }, [projectId, setSide])

  useEffect(() => {
    if (chatOpen) void api.notificationsSeen(projectId).catch(() => {})
    setOnScreen(n => {
      if (taskView && n.project?.id === projectId && n.kind === 'desktop_result') return true
      if (!chatOpen || n.project?.id !== projectId || n.source !== 'chat') return false
      void api.notificationsSeen(projectId).catch(() => {})
      return true
    })
    return () => setOnScreen(null)
  }, [chatOpen, projectId, taskView])

  const editorPrefs = useEditorSettings()
  const editorBody = (
    <>
      {doc && shared ? (
        <EditorContextMenu
          editor={editorHandle}
          canType={canEdit}
          canComment={false}
          onGoToPdf={pdfUrl ? () => void syncToPdf() : undefined}
          onOpenFile={path => visualFiles.commandActions?.openFile?.(path)}
          onOpenLabel={label => visualFiles.commandActions?.openLabel?.(label)}
        >
          <div className="h-full">
            <CodeEditor
              ref={setEditorRef}
              docKey={`${doc.docId}:${languageFor(doc.path)}`}
              path={doc.path}
              collab={shared}
              readOnly={!canEdit}
              metadata={metadata}
              onChange={onChange}
              onSave={() => void compile()}
              onFind={openSearch}
              cursorKey={`${viewKey}:cursor:${doc.docId}`}
              spelling={project ? { language: project.spellCheckLanguage, manager: hunspell } : undefined}
              visual={visualMode}
              visualFiles={visualFiles}
              annotations={annotations}
            />
          </div>
        </EditorContextMenu>
      ) : doc ? (
        <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
          {failed ? (
            `Cannot open: ${failed}`
          ) : (
            <>
              <Spinner /> {t('Connecting…')}
            </>
          )}
        </div>
      ) : binaryPath ? (
        <BinaryPreview url={api.fileUrl(projectId, binaryPath)} path={binaryPath} />
      ) : (
        <div className="flex h-full flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
          <FileText className="size-8 opacity-40" />
          {t('Select a file from the tree')}
        </div>
      )}
    </>
  )

  const latexDoc = !!doc && languageFor(doc.path) === 'latex'
  const recompileButton = (
    <Button
      size={compact ? 'icon-sm' : 'sm'}
      onClick={() => void compile()}
      disabled={compiling}
      className={compact ? undefined : 'author-compile min-w-24'}
      onMouseDown={e => e.preventDefault()}
      aria-label={t('Recompile')}
    >
      {compiling ? <Spinner /> : <Play className="fill-current" />}
      {!compact && <span>{compiling ? t('Compiling…') : t('Recompile')}</span>}
    </Button>
  )
  const viewSwitch = (
    <ViewSwitch
      layout={layout}
      narrow={narrow}
      compact={compact}
      onChange={next => {
        changeLayout(next)
        setShowLogs(false)
      }}
      onDetach={() => openPdfWindow(projectId)}
    />
  )
  const buildControls = pdfDetached ? (
    <>
      {recompileButton}
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t('Show the PDF here')}
            onClick={() => {
              pdfWindowSend({ type: 'close' })
              setPdfDetached(false)
            }}
          >
            <PanelRightOpen />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{t('Show the PDF here')}</TooltipContent>
      </Tooltip>
    </>
  ) : (
    <>
      <ButtonGroup className="shrink-0">
        {recompileButton}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" aria-label={t('More compile options')} className="relative border-l border-l-primary-foreground/20">
              <ChevronDown />
              {(compileSettings.draft || compileSettings.stopOnFirstError) && (
                <span className="absolute top-1 right-1 size-1.5 rounded-full bg-amber-300" aria-hidden />
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            <DropdownMenuItem disabled={compiling} onSelect={() => void compile()}>
              <Play /> {t('Recompile')}
              <DropdownMenuShortcut>⌘S</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem disabled={compiling} onSelect={() => void compile({ clean: true })}>
              <Eraser /> {t('Clean and recompile')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {smallControls && (
              <DropdownMenuItem onSelect={() => void syncToPdf()} disabled={!pdfUrl || !doc}>
                <LocateFixed /> {t('Go to PDF')}
              </DropdownMenuItem>
            )}
            <DropdownMenuCheckboxItem
              checked={compileSettings.autoCompile}
              onCheckedChange={v => setCompileSettings({ autoCompile: v === true })}
              onSelect={e => e.preventDefault()}
            >
              {t('Auto compile')}
            </DropdownMenuCheckboxItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-sm font-normal text-muted-foreground">{t('Compile mode')}</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={compileSettings.draft ? 'draft' : 'normal'} onValueChange={v => setCompileSettings({ draft: v === 'draft' })}>
              <DropdownMenuRadioItem value="normal" onSelect={e => e.preventDefault()}>
                {t('Normal')}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="draft" onSelect={e => e.preventDefault()}>
                {t('Fast [draft]')}
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-sm font-normal text-muted-foreground">{t('Compile error handling')}</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={compileSettings.stopOnFirstError ? 'stop' : 'continue'}
              onValueChange={v => setCompileSettings({ stopOnFirstError: v === 'stop' })}
            >
              <DropdownMenuRadioItem value="stop" onSelect={e => e.preventDefault()}>
                {t('Stop on first error')}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="continue" onSelect={e => e.preventDefault()}>
                {t('Try to compile despite errors')}
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </ButtonGroup>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={t('Logs')}
        title={t('Logs')}
        disabled={!result}
        onClick={() => {
          if (layout === 'editor') {
            reveal('pdf')
            setShowLogs(true)
          } else setShowLogs(v => !v)
        }}
        aria-pressed={layout !== 'editor' && showLogs && !!result}
        className={cn('relative', layout !== 'editor' && showLogs && result && 'bg-accent text-accent-foreground hover:bg-accent')}
      >
        <ScrollText />
        {!!errorCount && (
          <Badge variant="destructive" className="absolute -top-0.5 -right-0.5 h-4 min-w-4 px-1 text-[11px] tabular-nums">
            {errorCount}
          </Badge>
        )}
      </Button>
      {!smallControls && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-sm" onClick={() => void syncToPdf()} disabled={!pdfUrl || !doc} aria-label={t('Go to PDF')}>
              <LocateFixed />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('Go to PDF')}</TooltipContent>
        </Tooltip>
      )}
      {pdfUrl && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-sm" asChild>
              <a href={pdfUrl} download={`${title ?? 'output'}.pdf`} aria-label={t('Download PDF')}>
                <Download />
              </a>
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('Download PDF')}</TooltipContent>
        </Tooltip>
      )}
      {viewSwitch}
    </>
  )
  const authorTools = (
    <div className="author-tools flex shrink-0 items-center border-b bg-card">
      {layout !== 'pdf' && doc && shared && (
        <EditorToolbar
          editor={editorHandle}
          latex={latexDoc}
          editable={canEdit}
          visual={visualMode}
          onVisualChange={changeVisualMode}
          symbolsOpen={symbolsOpen && latexDoc}
          onToggleSymbols={() => setSymbolsOpen(v => !v)}
        />
      )}
      <div className="author-build ml-auto flex shrink-0 items-center gap-1 px-2">{buildControls}</div>
    </div>
  )
  const editorPane = (
    <div className={cn('flex h-full min-w-0 flex-col bg-card', latexDoc && visualMode && 'author-visual')}>
      {doc && shared && editorPrefs.breadcrumbs && <Breadcrumbs editor={editorHandle} path={doc.path} isTexFile={latexDoc} />}
      <div className="min-h-0 flex-1">{editorBody}</div>
      {latexDoc && canEdit && (
        <FigureModal
          getView={() => editor.current?.getView()}
          files={files}
          folders={folders}
          canUpload={canEdit}
          fileUrl={path => api.fileUrl(projectId, path)}
          upload={async (path, data) => {
            await api.writeFile(projectId, path, data)
            await refresh()
          }}
        />
      )}
      {symbolsOpen && latexDoc && canEdit && shared && (
        <div className="h-52 shrink-0">
          <SymbolPalette onClose={() => setSymbolsOpen(false)} />
        </div>
      )}
    </div>
  )

  const previewPane = (
    <section className="flex h-full min-w-0 flex-col bg-muted/40">
      <div className="relative min-h-0 flex-1">
        <PdfViewer ref={pdf} positionKey={`${viewKey}:pdf`} url={pdfUrl} compiling={compiling} onSyncToCode={pos => void syncToCode(pos)} />
        <AnimatePresence>
          {showLogs && result && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              transition={{ duration: 0.15 }}
              className="absolute inset-0 bg-background"
            >
              <LogPanel
                result={result}
                rawLogUrl={logUrl}
                onJump={(file, line) => {
                  if (layout === 'pdf') reveal('editor')
                  void open(file, line)
                }}
                canFix={canEdit}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </section>
  )

  /** The open side panel: beside the editor, or over it on a phone. */
  const sidePane: { id: string; props: Omit<PanelProps, 'children' | 'id'>; node: ReactNode } | null =
    side === 'files'
      ? {
          id: 'tree',
          props: { className: 'author-files bg-sidebar' },
          node: (
              <div className="flex h-full flex-col">
                {/* A flex column, so the tree scrolls inside its share instead of running under the outline. */}
                <div className="flex min-h-0 flex-1 flex-col">
                  <FileTree
                    projectId={projectId}
                    downloadUrl={api.downloadUrl(projectId)}
                    files={files}
                    folders={folders}
                    activePath={doc?.path ?? binaryPath}
                    peers={peers}
                    canEdit={canEdit}
                    onOpen={(path, binary) => {
                      if (compact) setSide(null)
                      if (layout === 'pdf') reveal('editor')
                      void run(() => open(path, undefined, binary))
                    }}
                    onCreate={createEntry}
                    onMove={moveEntry}
                    onDelete={deleteEntry}
                    onUpload={uploadFiles}
                    linked={linked}
                    onAddLinked={setLinkDir}
                    onRefreshLinked={path => void refreshLinked(path)}
                  />
                </div>
                <OutlinePane editor={editorHandle} isTexFile={!!doc && doc.path.endsWith('.tex')} />
              </div>
          ),
        }
      :     side === 'references'
      ? {
          id: 'references',
          props: { className: undefined },
          node: (
              <motion.aside initial={{ opacity: 0, x: -16 }} animate={{ opacity: 1, x: 0 }} className="flex h-full flex-col bg-card">
                <ReferencesPanel
                  projectId={projectId}
                  canEdit={canEdit}
                  canType={canEdit}
                  bibPaths={files.filter(f => /\.bib$/i.test(f.path)).map(f => f.path)}
                  bibSources={bibSources}
                  version={metadata}
                  getView={() => editor.current?.getView()}
                  onClose={() => setSide('files')}
                />
              </motion.aside>
          ),
        }
      :     side === 'search'
      ? {
          id: 'search',
          props: { className: undefined },
          node: (
              <motion.aside initial={{ opacity: 0, x: -16 }} animate={{ opacity: 1, x: 0 }} className="flex h-full flex-col bg-card">
                <SearchPanel
                  projectId={projectId}
                  canReplace={canEdit}
                  seed={searchSeed}
                  currentPath={doc?.path}
                  onOpenMatch={(path, from, to) => {
                      if (compact) setSide(null)
                      if (layout === 'pdf') reveal('editor')
                      void run(() => openRange(path, from, to))
                    }}
                  onClose={() => setSide('files')}
                />
              </motion.aside>
          ),
        }
      :     side === 'versions' && project && canEdit
      ? {
          id: 'versions',
          props: { className: undefined },
          node: (
            <DraftPanel project={project} owner={role === 'owner'} compact={compact} blocked={switchBlock}
              onCompare={versions => setComparison({ target: projectId, versions })}
              onClose={() => setSide(compact ? null : 'files')} onRenamed={setProject} />
          ),
        }
      :     chatOpen
      ? {
          id: 'chat',
          props: { className: undefined },
          node: (
              <motion.aside initial={{ opacity: 0, x: -16 }} animate={{ opacity: 1, x: 0 }} className="flex h-full flex-col bg-card">
                <ChatPanel
                  projectId={projectId}
                  userId={user.id}
                  members={members}
                  messages={chat.messages}
                  hasMore={chat.hasMore}
                  error={chat.error}
                  onLoadOlder={chat.loadOlder}
                  onChanged={() => void chat.refresh()}
                  onClose={() => setSide('files')}
                />
              </motion.aside>
          ),
        }
      : null

  return (
    <div className="author-workspace flex h-full flex-col bg-background">
      <header className="flex h-12 shrink-0 items-center gap-1 border-b bg-card px-1 sm:gap-2 sm:px-3">
        <Tooltip>
          <TooltipTrigger asChild>
            <a href="#/" aria-label={t('Back to workspace')} className="flex shrink-0 items-center gap-2 rounded-md pr-1">
              <LogoMark className="size-8 lg:hidden" />
              <Logo className="max-lg:hidden" />
            </a>
          </TooltipTrigger>
          <TooltipContent>{t('Back to workspace')}</TooltipContent>
        </Tooltip>

        <div className="author-title flex min-w-0 flex-1 items-center gap-0.5 sm:gap-2 sm:border-l sm:px-3">
          <ProjectName name={project?.name} canEdit={canEdit} onRename={name => run(() => update({ name }))} />
          {project?.draft && canEdit && (
            <Button size="sm" variant="outline" className="max-w-[48%] gap-1 sm:max-w-[42%]" onClick={toggleVersions}
              title={project.draft.label} aria-pressed={side === 'versions' && !historyOpen}
              aria-label={(zh ? '目前版本 ' : 'Current version ') + project.draft.label}>
              <Layers className="max-sm:hidden" /><span className="truncate">{project.draft.label}</span>
              <ChevronDown className="max-sm:hidden" />
            </Button>
          )}
          <SyncStatus connected={connected} unsynced={unsynced} hasDoc={!!doc} />
        </div>

        <div className="flex shrink-0 items-center gap-0.5 sm:gap-1.5">
          <div className="hidden xl:contents">
            <PresenceAvatars peers={peers} />
          </div>
          <Button
            variant="ghost"
            onClick={() => setHistoryOpen(v => !v)}
            aria-pressed={historyOpen}
            aria-label={t('History')}
            className={historyOpen ? 'bg-accent text-accent-foreground hover:bg-accent' : ''}
          >
            <HistoryIcon /> <span className="hidden sm:inline">{t('History')}</span>
          </Button>
          <Button variant="outline" onClick={() => setSharing(true)} aria-label={t('Share')}>
            <UserPlus /> <span className="hidden sm:inline">{t('Share')}</span>
          </Button>
          {canEdit && project && (
            <Button asChild>
              <a
                href={`#/proof/${project.id}`}
                aria-label={zh ? '送審與討論' : t('Review')}
                onClick={e => {
                  if (unsynced > 0) {
                    e.preventDefault()
                    toast.info(t('Saving…'))
                  }
                }}
              >
                <MessageSquareText />
                <span className="hidden sm:inline">{zh ? '送審與討論' : t('Review')}</span>
              </a>
            </Button>
          )}
        </div>
      </header>

      <AnimatePresence>
        {error && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
            <div className="flex items-center gap-2 border-b border-destructive/20 bg-destructive/10 px-3 py-1.5 text-sm text-destructive">
              <CircleAlert className="size-4 shrink-0" />
              <span className="flex-1">{error}</span>
              <Button variant="ghost" size="icon-xs" onClick={() => setError(undefined)} aria-label={t('Dismiss')}>
                <X />
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {historyOpen && (
        <HistoryView
          projectId={projectId}
          canEdit={canEdit}
          onClose={() => setHistoryOpen(false)}
          onRestored={async () => {
            await refresh()
          }}
        />
      )}

      <div className={`author-body min-h-0 flex-1 ${historyOpen ? 'hidden' : 'flex'}`}>
        <EditorRail
          items={[
            { id: 'files', icon: FolderTree, label: t('Files'), active: side === 'files', onClick: () => setSide(v => (v === 'files' ? null : 'files')) },
            { id: 'search', icon: Search, label: t('Search'), active: side === 'search', onClick: () => setSide(v => (v === 'search' ? null : 'search')) },
            {
              id: 'references',
              icon: Library,
              label: t('References'),
              active: side === 'references',
              onClick: () => setSide(v => (v === 'references' ? null : 'references')),
            },
            { id: 'versions', icon: Layers, label: zh ? '版本' : 'Versions', active: side === 'versions', onClick: toggleVersions },
            { id: 'chat', icon: MessagesSquare, label: t('Chat'), active: chatOpen, count: chat.unread, onClick: () => setSide(v => (v === 'chat' ? null : 'chat')) },
            ...(canEdit ? [{ id: 'writing', icon: PenLine, label: zh ? 'AI 寫作' : 'AI writing', active: writingOpen, onClick: () => setWritingOpen(true) }] : []),
          ]}
          bottom={[
            { id: 'guide', icon: BookOpen, label: guide.label, active: guide.open, onClick: guide.show },
            { id: 'shortcuts', icon: Keyboard, label: t('Shortcuts'), active: shortcutsOpen, onClick: () => setShortcutsOpen(true) },
            { id: 'settings', icon: Settings2, label: t('Settings'), active: settingsOpen, onClick: () => setSettingsOpen(true) },
          ]}
        />
        <div className="relative flex min-h-0 min-w-0 flex-1">
          <ResizablePanelGroup
            orientation="horizontal"
            onLayoutChanged={(_, meta) => {
              if (meta.isUserInteraction && sidePanel.current) {
                remember(`${viewKey}:side`, String(sidePanel.current.getSize().inPixels))
              }
            }}
          >
            {sidePane && !compact && (
              <>
                {/* One panel for every kind, so switching keeps the width the person set. */}
                <ResizablePanel
                  id="side"
                  panelRef={sidePanel}
                  groupResizeBehavior="preserve-pixel-size"
                  defaultSize={sideWidth}
                  minSize={240}
                  maxSize="45%"
                  {...sidePane.props}
                >
                  {sidePane.node}
                </ResizablePanel>
                <ResizableHandle />
              </>
            )}
            <ResizablePanel id="workspace" minSize={narrow ? '55%' : 570}>
              <div className="author-main flex h-full min-w-0 flex-col">
                {authorTools}
                <AuthorPanes layout={layout} storageKey={`${viewKey}:split`} editor={editorPane} preview={pdfDetached ? null : previewPane} />
              </div>
            </ResizablePanel>
          </ResizablePanelGroup>
          {sidePane && compact && <div className={cn('absolute inset-0 z-20 flex flex-col bg-card', sidePane.props.className)}>{sidePane.node}</div>}
        </div>
      </div>
      {canEdit && project?.id === projectId && (
        <WritingAssistant key={projectId} projectId={projectId} open={writingOpen} onOpenChange={setWritingOpen}
          editor={shared && layout !== 'pdf' ? editorHandle : null} docId={doc?.docId} latex={latexDoc}
          onDesktop={role === 'owner' ? () => setTaskView('new') : undefined} synced={!switchBlock} />
      )}
      {role === 'owner' && project?.id === projectId && taskView &&
        <DesktopTasks key={projectId} projectId={projectId} userId={user.id} paths={files.map(f => f.path)}
          initialPath={doc?.path ?? project.rootFile} initialTab={taskView} blocked={switchBlock}
          onClose={() => setTaskView(undefined)} onCompare={compareTasks} />}
      {canEdit && project?.id === projectId && comparison?.target === projectId &&
        <CompareDrafts initialPath={comparison.path} initialIds={comparison.ids} current={projectId} versions={comparison.versions} blocked={switchBlock} onClose={() => setComparison(undefined)} />}
      <LinkedFileDialog
        projectId={projectId}
        dir={linkDir}
        existing={new Set(files.map(f => f.path))}
        onClose={() => setLinkDir(undefined)}
        onAdded={path =>
          void run(async () => {
            const tree = await refresh()
            await loadLinked()
            await open(path, undefined, tree.files.find(f => f.path === path)?.binary)
          })
        }
      />
      <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} canComment={false} />
      <ProjectSettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        project={project}
        canEdit={canEdit}
        isOwner={role === 'owner'}
        texFiles={texFiles.map(f => f.path)}
        spellOptions={spellOptions}
        onUpdate={patch => void run(() => update(patch))}
        onWordCount={() => setWordCountOpen(true)}
        onCopy={() => project && openCopyProject(projectId, project.name)}
        onConvert={() => project && openConvert(projectId, project.name)}
      />
      <WordCountDialog
        projectId={projectId}
        rootFile={project?.rootFile}
        openPath={doc?.path}
        language={project?.spellCheckLanguage}
        open={wordCountOpen}
        onOpenChange={setWordCountOpen}
      />
      <ShareDialog
        projectId={projectId}
        projectName={title}
        userId={user.id}
        canManage={role === 'owner'}
        open={sharing}
        onOpenChange={setSharing}
        onChanged={() => void refresh()}
      />
    </div>
  )
}

type SidePanel = 'files' | 'search' | 'references' | 'versions' | 'chat'

type RailItem = { id: string; icon: LucideIcon; label: string; active: boolean; count?: number; onClick: () => void }

/** Overleaf's rail: one labelled icon per side panel (the active one highlighted), and project settings at the bottom. */
function EditorRail({ items, bottom }: { items: RailItem[]; bottom: RailItem[] }) {
  const button = (item: RailItem) => (
    <button
      key={item.id}
      type="button"
      onClick={item.onClick}
      aria-pressed={item.active}
      className={`relative flex w-full flex-col items-center gap-1 rounded-md px-1 py-1.5 text-[11px] leading-none whitespace-nowrap transition-colors [&_svg]:size-[18px] ${
        item.active ? 'bg-accent font-medium text-accent-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
      }`}
    >
      <item.icon />
      <span className="max-md:sr-only">{item.label}</span>
      {!!item.count && (
        <span className="absolute top-0.5 right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[11px] leading-none font-medium text-primary-foreground tabular-nums">
          {item.count > 99 ? '99+' : item.count}
        </span>
      )}
    </button>
  )
  return (
    <nav className="author-rail flex min-w-13 shrink-0 flex-col items-stretch gap-0.5 overflow-y-auto border-r bg-card p-1" aria-label={t('Panels')}>
      {items.map(button)}
      <div className="mt-auto" />
      {bottom.map(button)}
    </nav>
  )
}

const VIEWS = [
  { id: 'editor', icon: Code2, label: tk('Editor only') },
  { id: 'split', icon: Columns2, label: tk('Editor & PDF') },
  { id: 'pdf', icon: FileText, label: tk('PDF only') },
] as const

/**
 * The one switch between the editor, the PDF or both (Overleaf's layouts),
 * and the PDF in a window of its own. Side by side needs room; a phone gets
 * the two single views only.
 */
function ViewSwitch({
  layout,
  narrow,
  compact,
  onChange,
  onDetach,
}: {
  layout: PdfLayout
  narrow: boolean
  compact: boolean
  onChange: (layout: PdfLayout) => void
  onDetach: () => void
}) {
  const item = (active: boolean) =>
    cn(
      'flex size-7 items-center justify-center rounded-[5px] text-muted-foreground transition-colors hover:text-foreground [&_svg]:size-4',
      active && 'bg-background text-foreground shadow-sm',
    )
  return (
    <>
      <div className="flex h-8 shrink-0 items-center gap-0.5 rounded-md bg-muted p-0.5" role="radiogroup" onKeyDown={switchWithArrows} aria-label={t('View')}>
        {VIEWS.filter(v => v.id !== 'split' || !narrow).map(v => (
          <Tooltip key={v.id}>
            <TooltipTrigger asChild>
              <button
                type="button"
                role="radio"
                tabIndex={layout === v.id ? 0 : -1}
                aria-checked={layout === v.id}
                aria-label={t(v.label)}
                className={item(layout === v.id)}
                onMouseDown={e => e.preventDefault()}
                onClick={() => onChange(v.id)}
              >
                <v.icon />
              </button>
            </TooltipTrigger>
            <TooltipContent>{t(v.label)}</TooltipContent>
          </Tooltip>
        ))}
      </div>
      {!compact && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button type="button" aria-label={t('Open the PDF in a new window')} className={item(false)} onMouseDown={e => e.preventDefault()} onClick={onDetach}>
              <ExternalLink />
            </button>
          </TooltipTrigger>
          <TooltipContent>{t('Open the PDF in a new window')}</TooltipContent>
        </Tooltip>
      )}
    </>
  )
}

function BinaryPreview({ url, path }: { url: string; path: string }) {
  const name = path.slice(path.lastIndexOf('/') + 1)
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b px-3 text-sm text-muted-foreground">
        <FileImage className="size-4" />
        <span className="truncate font-mono">{path}</span>
        <Button variant="ghost" size="sm" className="ml-auto" asChild>
          <a href={url} download={name}>
            <Download /> {t('Download')}
          </a>
        </Button>
      </div>
      {path.toLowerCase().endsWith('.pdf') ? (
        // The same view as the build's PDF, filling the pane.
        <div className="relative min-h-0 flex-1">
          <PdfViewer url={url} />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-muted p-6">
          {IMAGE_EXT.test(path) ? (
            // On white, as on the page: figures are drawn for paper, and a transparent one
            // would vanish on a dark theme.
            <motion.img
              initial={{ opacity: 0, scale: 0.97 }}
              animate={{ opacity: 1, scale: 1 }}
              src={url}
              alt={name}
              className="max-h-full max-w-full bg-white object-contain shadow-md"
            />
          ) : (
            <p className="text-sm text-muted-foreground">{t('No preview for this file type.')}</p>
          )}
        </div>
      )}
    </div>
  )
}

function SyncStatus({ connected, unsynced, hasDoc }: { connected: boolean; unsynced: number; hasDoc: boolean }) {
  if (!connected) {
    return (
      <Badge variant="outline" className="shrink-0 gap-1 border-amber-300 text-amber-700 max-sm:px-0.5 dark:border-amber-500/40 dark:text-amber-300">
        <CloudOff /> <span className="max-sm:sr-only">{t('Offline · reconnecting')}</span>
      </Badge>
    )
  }
  if (!hasDoc) return null
  return (
    <span className="flex shrink-0 items-center gap-1 text-sm whitespace-nowrap text-muted-foreground">
      {unsynced > 0 ? <Spinner className="size-3" /> : <CloudCheck className="size-3.5" />}
      <span className="hidden sm:inline">{unsynced > 0 ? t('Saving…') : t('Saved')}</span>
    </span>
  )
}

/** Everyone else in the project, with the file they have open. */
function PresenceAvatars({ peers }: { peers: Peer[] }) {
  // One avatar per person even if they have several tabs open.
  const people = [...new Map(peers.map(p => [p.user.id, p])).values()]
  if (people.length === 0) return null
  return (
    <div className="mr-1 flex -space-x-1.5" aria-label={t('People in this project')}>
      <AnimatePresence initial={false}>
        {people.slice(0, 5).map(p => (
          <Tooltip key={p.user.id}>
            <TooltipTrigger asChild>
              <motion.span
                initial={{ scale: 0, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0, opacity: 0 }}
                className="flex size-7 items-center justify-center rounded-full text-sm font-semibold text-white ring-2 ring-card"
                style={{ background: p.user.color }}
              >
                {initials(p.user.name)}
              </motion.span>
            </TooltipTrigger>
            <TooltipContent>
              {p.user.name}
              {p.path ? ` · ${p.path}` : ''}
            </TooltipContent>
          </Tooltip>
        ))}
      </AnimatePresence>
      {people.length > 5 && (
        <span className="flex size-7 items-center justify-center rounded-full bg-muted text-sm ring-2 ring-card">+{people.length - 5}</span>
      )}
    </div>
  )
}
