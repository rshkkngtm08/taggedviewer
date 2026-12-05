let autoSyncTimer: NodeJS.Timeout | null = null

export const getAutoSyncTimer = () => autoSyncTimer

export const setAutoSyncTimer = (timer: NodeJS.Timeout | null) => {
  autoSyncTimer = timer
}

/** 予約済みの自動同期を取り消す */
export const clearAutoSyncTimer = () => {
  if (autoSyncTimer) {
    clearTimeout(autoSyncTimer)
    autoSyncTimer = null
  }
}
