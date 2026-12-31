// LaTeX Workspace · 2026-12-30 · A single fictional report throughout the tour.
import type { ReactNode } from 'react'
import {
  Archive, BookOpenText, Code2, FilePlus2, FolderTree, Layers, MessageSquareText,
  PenLine, Play, UserPlus, type LucideIcon,
} from 'lucide-react'

export type GuideStep = {
  topic: string
  icon: LucideIcon
  title: string
  instruction: string
  examples: [string, ReactNode][]
  tip: string
}

export function guideSteps(zh: boolean): GuideStep[] {
  const say = (chinese: string, english: string) => zh ? chinese : english
  const report = say('校園樹蔭觀察', 'Campus shade survey')
  const heading = say('觀察方法', 'Methods')
  const sentence = say('我們在正午量測樹影。', 'We measured the shadows at noon.')
  const source = <code>{'\\section{' + heading + '}\n' + sentence}</code>
  const article = <div className="font-serif"><strong className="text-lg">{heading}</strong><p>{sentence}</p></div>
  return [
    {
      topic: say('專案清單', 'Projects'), icon: FilePlus2,
      title: say('從一份期末報告開始', 'Start a class report'),
      instruction: say('在專案清單按「新增專案」，輸入名稱並選範本。\n已有 Overleaf 專案就按「匯入」，選擇整份原始碼 ZIP。',
        'Choose New project, give it a name and pick a template. For an existing Overleaf project, choose Import and select the source ZIP.'),
      examples: [
        [say('新增專案', 'New project'), <div><strong>{report}</strong><p>{say('從範本開啟主文件 main.tex', 'Start with main.tex from a template')}</p></div>],
        [say('匯入', 'Import'), <code>{'shade.zip\nmain.tex · trees.png · sources.bib'}</code>],
        [say('與我共用', 'Shared'), say('擁有者將「校園樹蔭觀察」共用給你後，就能從這裡開啟。', 'Open Campus shade survey here once its owner shares it with you.')],
      ],
      tip: say('註冊後就能自建專案，用標籤和搜尋整理，完成後再封存。他人分享給你的專案才會出現在「與我共用」。',
        'Create your own projects, use tags and search, and archive finished work. Shared lists projects others have granted you access to.'),
    },
    {
      topic: say('編輯與版面', 'Editor & layout'), icon: Code2,
      title: say('同一段文字，換個方式看', 'View the same passage two ways'),
      instruction: say('開啟 .tex 檔，用「視覺化」改句子，用「程式碼」調整 LaTeX 指令。編輯模式和 PDF 版面可分開切換。',
        'Open a .tex file. Use Visual to edit sentences and Code to adjust LaTeX commands. You can change the PDF layout independently.'),
      examples: [
        [say('視覺化', 'Visual'), article],
        [say('程式碼', 'Code'), source],
        [say('編輯器和 PDF', 'Editor & PDF'), <div className="grid grid-cols-2 gap-3"><div className="border-r pr-2 text-xs">{source}</div>{article}</div>],
      ],
      tip: say('專心寫作可選「僅編輯器」，校稿選「僅 PDF」。大螢幕可以拖動分隔線調整雙欄，手機則在兩個畫面間切換。',
        'Choose Editor only to focus or PDF only to proofread. Drag the divider on a wide screen. On a phone, switch between the two views.'),
    },
    {
      topic: say('檔案與文獻', 'Files & references'), icon: FolderTree,
      title: say('把圖片和引用放進內文', 'Add a figure and a citation'),
      instruction: say('在「檔案」上傳圖片與 .bib 書目檔。把游標放在內文，再從「參考文獻」搜尋作者、標題或引用鍵，點選條目即可插入。',
        'Upload an image and a .bib file in Files. Place the cursor in your text, then search References by author, title or key. Pick an entry to insert it.'),
      examples: [
        [say('插入圖片', 'Figure'), <code>{'\\usepackage{graphicx}\n…\n\\includegraphics{trees.png}'}</code>],
        [say('引用文獻', 'Citation'), <code>{'sources.bib → shade2026\n\\cite{shade2026}'}</code>],
      ],
      tip: say('找不到引用時，用「搜尋」核對專案各檔案中的引用鍵，再確認主文件有載入正確的書目檔。',
        'For an unresolved citation, use Search to check the key across the project. Make sure the main document loads the correct bibliography.'),
    },
    {
      topic: say('編譯與定位', 'Compile & locate'), icon: Play,
      title: say('讓 PDF 跟上最新修改', 'Check the latest PDF'),
      instruction: say('在「設定」確認主文件與編譯器，再按「重新編譯」。旁邊的選單能開啟自動編譯。失敗時先查看「記錄檔」中的第一個錯誤。',
        'Check the main document and compiler in Settings. Click Recompile or enable automatic builds in its menu. If a build fails, start with the first error in Logs.'),
      examples: [
        [say('編譯成功', 'Success'), say('main.tex → main.pdf\n核對預覽中是否出現「觀察方法」。', 'main.tex → main.pdf\nLook for Methods in the preview.')],
        [say('找不到圖片', 'Missing image'), say('找不到 trees.png。請對照「檔案」核對路徑、大小寫和副檔名，修正後再編譯。',
          'Cannot find trees.png. Compare the path, capitalization and extension with Files. Correct the name and recompile.')],
      ],
      tip: say('桌面版可用「跳至 PDF」查看游標所在段落，或雙擊 PDF 回到原始碼。編譯失敗時，畫面可能還是上次的 PDF。',
        'On desktop, use Go to PDF at the cursor or double-click the PDF to locate the source. A failed build can leave the previous PDF on screen.'),
    },
    {
      topic: say('版本與還原', 'Versions & history'), icon: Layers,
      title: say('保留兩種寫法，分開比較', 'Compare two working drafts'),
      instruction: say('在「版本」按「新增版本」保留不同寫法。開啟想更新的版本，按「比較版本」並排核對段落、PDF 和引用。擁有者可逐段預覽後採用，來源稿會保留。',
        'Keep alternatives with Versions → New version. Open the version to update and choose Compare versions for text, PDFs and citations. Owners can preview and adopt individual paragraphs without changing the source.'),
      examples: [
        [say('原版', 'Original'), say('完整報告 · 含觀察方法、結果和附錄。', 'Full report with methods, results and an appendix.')],
        [say('精簡版', 'Short version'), say('課堂摘要 · 只保留結果與圖表。原版仍有附錄。', 'Class summary with results and figures. The original keeps its appendix.')],
      ],
      tip: say('新版預設只有擁有者能開啟，請另外共用。要查看差異或還原目前草稿的舊內容，請開「版本記錄」。',
        'Only the owner can open the new draft until they share it. Use History to compare or restore earlier edits within the current draft.'),
    },
    {
      topic: say('帳號與共編', 'Accounts & sharing'), icon: UserPlus,
      title: say('讓同學加入你的報告', 'Write with a classmate'),
      instruction: say('團隊管理員有名額時，從後台「設定 → 管理 → 邀請」邀請一般成員。新成員可自建專案，註冊不會自動取得任何專案內容。共編需由專案擁有者另行分享。',
        'Team managers with available slots can invite regular members only, under Settings → Administration → Invitations. New members can start their own projects. Access to existing projects requires separate sharing by the owner.'),
      examples: [
        [say('帳號邀請', 'Account invitation'), say('團隊管理員只能邀請一般成員。設定有效期限後，私下傳送個別註冊連結。只有站主能調整邀請名額、AI 權限和額度。',
          'Team managers can only invite regular members. Set an expiry and send each registration link privately. Only the site owner can set invitation limits, AI access and budgets.')],
        [say('專案共用', 'Project access'), say('擁有者開啟專案的「共用」，搜尋完整使用者名稱，選取成員並指定編輯者權限，再按「＋」。',
          'As project owner, open Share, search for the full username, select the member, choose Editor and press +.')],
      ],
      tip: say('草稿會即時同步，可用「聊天」分工。離開前先確認已同步。只想請人看稿，請改用送審版的訪客連結。',
        'Drafts sync live. Use Chat to divide the work and check sync before leaving. For feedback only, use a guest link to a review copy.'),
    },
    {
      topic: say('AI 寫作', 'AI writing'), icon: PenLine,
      title: say('用自己的 AI 或內建 GPT', 'Use your own AI or built-in GPT'),
      instruction: say('開啟「AI 寫作」→「連接我的 AI」，依指示連接 Codex 或 Claude Code，選擇草稿、權限與期限。回到「AI 寫作」選任務，開啟同機工具，確認後再送出。也可以複製貼上。已開通內建 GPT 也可以選文後直接請它修改。',
        'Choose AI writing → Connect my AI. Set up Codex or Claude Code and choose drafts, permissions and duration. Pick a task, open the app on this computer and review before sending. You can also copy and paste. If enabled, built-in GPT can also suggest edits to selected text.'),
      examples: [
        [say('手機派工', 'From a phone'), say('在設定配對電腦並啟動連接程式。在手機開啟「交給我的電腦」，選一份檔案、工具和指令。任務完成後回到「任務紀錄」比較新版本，逐段確認採用。', 'Pair a computer in Settings and run the connector. Choose Send to my computer, select a file and tools, and enter instructions. In History, compare the drafts and approve individual changes.')],
        [say('只改副本', 'Edit a copy'), say('只勾選這一稿，選「只改新副本」。要套用會議範本，再勾選範本權限。', 'Choose this draft and Edit new copies only. For conference conversion, also allow templates.')],
        [say('指令範例', 'Prompt'), say('精簡英文，保留數據與 LaTeX 指令。\nWe made a measurement of the shadows at noon.',
          'Make this sentence concise. Keep all data and LaTeX commands.\nWe made a measurement of the shadows at noon.')],
        [say('範例差異', 'Sample diff'), <p>We <del>made a measurement of</del> <ins className="font-medium text-(--lw-deep)">measured</ins> the shadows at noon.</p>],
      ],
      tip: say('外部工具可能將授權內容傳給供應商。先確認資料適合分享，完成後可在「設定」撤銷。內建 GPT 只會傳送你確認的指令與片段。',
        'Your tool may send authorized content to its provider. Check what you can share and revoke access in Settings when finished. Built-in GPT sends only the prompt and excerpt you confirm.'),
    },
    {
      topic: say('送審與訪客', 'Review copies'), icon: BookOpenText,
      title: say('讓訪客只看到指定版本', 'Share a fixed review copy'),
      instruction: say('擁有者在「送審與討論」按「建立送審版」，再從該版「邀請訪客」選權限與期限。訪客免註冊，無法編輯草稿。',
        'As owner, open Review and choose Create edition. In that edition, choose Invite guest and set permission and expiry. Guests need no account and cannot edit the draft.'),
      examples: [
        [say('閱讀', 'View'), say('訪客可以閱讀和下載這一版的 PDF。', 'Guests can read and download the PDF for this edition.')],
        [say('審閱', 'Review'), say('另可閱讀文章、看見同版的討論與姓名、留言和提出修改建議。', 'Guests can also read the article, see discussions and names in this edition, comment and suggest edits.')],
      ],
      tip: say('連結只能領取一次，之後須用原瀏覽器開啟。每人各傳一條，可隨時撤銷。草稿更新後，請重新建立送審版並另發連結。',
        'Each link can be claimed once in a single browser. Send one per guest and revoke it at any time. For a revised draft, create a new edition and new links.'),
    },
    {
      topic: say('留言與修訂', 'Feedback'), icon: MessageSquareText,
      title: say('從一段文字開始討論', 'Discuss a specific passage'),
      instruction: say('審閱者選取文章或 PDF 文字後可留言或建議修改。討論圖表時，在 PDF 按「框選圖表」再拖曳範圍。可回覆留言，提出者也能撤回待處理的建議。',
        'Reviewers can select article or PDF text to comment or suggest an edit. For a figure, use Select region and drag on the PDF. Reply in the discussion or withdraw your pending suggestion.'),
      examples: [
        [say('留言', 'Comment'), say('「正午」是指當地時間中午十二點嗎？', 'Does “noon” mean 12 pm local time?')],
        [say('建議修改', 'Suggest edit'), <p>{say('我們在', 'We measured the shadows at ')}<del>{say('正午', 'noon')}</del> <ins>{say('當地時間中午十二點', '12 pm local time')}</ins>{say('量測樹影。', '.')}</p>],
      ],
      tip: say('建議不會直接改稿。擁有者逐筆接受或拒絕。若顯示「待確認」，請到草稿人工核對。處理完留言後可按「解決」。',
        'Suggestions leave the draft untouched until accepted. Owners can accept or reject each one. For Check manually, verify the passage in the draft. Resolve comments when finished.'),
    },
    {
      topic: say('下載與交接', 'Export & handoff'), icon: Archive,
      title: say('帶走正確版本的檔案', 'Download the right files'),
      instruction: say('要交付草稿，先確認目前版本和編譯結果，再下載 PDF。要保留送審時的內容，請從指定送審版下載。',
        'For a working draft, confirm the version and build before downloading the PDF. To keep a copy exactly as reviewed, download from the selected edition.'),
      examples: [
        [say('草稿', 'Draft'), say('編輯器下載 PDF。專案清單的更多選單可下載原始碼 ZIP。', 'Download the PDF in the editor. Get the source ZIP from the project menu in the project list.')],
        [say('送審版', 'Edition'), say('擁有者與編輯者可在該版下載配對的 PDF 和 ZIP。', 'Owners and editors can download the matching PDF and ZIP from that edition.')],
        [say('複製變更', 'Copy changes'), say('先預覽討論範圍，確認沒有敏感內容後再複製，貼到自己的訊息中。', 'Preview the selected scope, check for sensitive details, then copy the changes into your message.')],
      ],
      tip: say('在專案清單上方或編輯器工具列按「使用說明」，隨時可重看。常用指令可在編輯器的「快速鍵」查詢。',
        'Reopen User guide from the project header or the editor toolbar. Open Shortcuts in the editor to look up common commands.'),
    },
  ]
}
