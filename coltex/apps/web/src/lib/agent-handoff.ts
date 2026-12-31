// The URI is visible to OS handlers. Only include a fixed task and the opaque draft ID.
const tasks = (zh: boolean) => zh ? [
  ['檢查編譯與引用', '編譯這份草稿並核對文獻引用。列出錯誤位置和建議修法，附上本次 PDF 連結，不改檔。'],
  ['提出文字建議', '閱讀摘要，逐句提出精簡建議，保留數據、公式和引用。用 suggest_change 送交擁有者審核，不直接改稿。'],
  ['另開版本與存檔', '保留原稿，先和我確認新版本名稱與改寫方向。用 create_draft 另開版本，只修改新稿。編譯、比對差異後，在新稿儲存具名歷史版本。'],
  ['套用會議範本', '先問我要套用哪個會議範本和新版本名稱。只用指定的內建格式、我授權的範本專案或提供的 ZIP，透過 convert_to_template 建立新稿。編譯並比對原稿，列出仍需人工核對的項目。'],
] : [
  ['Check build and citations', 'Compile and check citations. Report locations, suggested fixes and the link to this PDF. Do not edit files.'],
  ['Suggest prose changes', 'Suggest concise edits to the abstract. Keep numbers, math and citations. Use suggest_change for owner review without editing the draft.'],
  ['Fork and save', 'Ask for a new version label and editing goals. Use create_draft, edit only that copy, compile it, compare with the original and save a named snapshot in the new draft.'],
  ['Apply a conference template', 'Confirm the conference template and new version label with me. Use convert_to_template with my selected format, authorized templateDraft or provided ZIP. Compile the new copy, compare with the original and flag anything to review.'],
]

export function taskNames(zh: boolean) {
  return tasks(zh).map(([label]) => label)
}

export function agentTask(projectId: string, index: number, zh: boolean) {
  // Same alphabet and length as newProjectId in projects/service.ts.
  if (!/^[A-Za-z0-9]{12}$/.test(projectId) || !Number.isInteger(index)) return null
  const task = tasks(zh)[index]
  if (!task) return null
  const prompt = (zh
    ? '請用 LaTeX Workspace MCP 的 list_projects 核對草稿 ID ' + projectId + '。找不到或權限不足就停下，不要改用其他草稿。'
    : 'Use LaTeX Workspace MCP list_projects to verify draft ID ' + projectId + '. Stop if missing or unauthorized. Do not substitute another draft. ') + task[1]
  const encoded = encodeURIComponent(prompt)
  return { prompt, codex: 'codex://new?prompt=' + encoded, claude: 'claude-cli://open?q=' + encoded }
}
