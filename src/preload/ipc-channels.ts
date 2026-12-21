/**
 * レンダラーから呼べる IPC チャンネル。
 *
 * Rust 側 (`src-tauri/src/ipc.rs` の `dispatch`) はここに無いチャンネルを拒否する。
 * チャンネルを増やすときは `ipc.rs` とレンダラーの型付きクライアント
 * (`src/renderer/src/lib/ipc.ts`) に足したうえで、この一覧も更新する。
 * ずれると `ipc-channels.test.ts` が落ちる。
 */
export const INVOKE_CHANNELS = [
  'app:checkForUpdates',
  'app:downloadUpdate',
  'app:getVersion',
  'app:installUpdate',
  'db:addTagsToImages',
  'db:clear',
  'db:createTagGroup',
  'db:deleteSmartFolder',
  'db:deleteTagGroup',
  'db:exportTags',
  'db:getImageCount',
  'db:getImages',
  'db:getImagesByTagFilter',
  'db:getSmartFolders',
  'db:getTagGroups',
  'db:getTags',
  'db:getTagsForImage',
  'db:importTags',
  'db:mergeTags',
  'db:removeTagsFromImages',
  'db:renameTag',
  'db:saveSmartFolder',
  'db:searchImagesByPrompt',
  'db:toggleFavoriteTag',
  'db:toggleHiddenTag',
  'db:updateTagGroup',
  'dialog:openDirectory',
  'image:getMetadata',
  'images:cancelFileOperation',
  'images:fileOperation',
  'images:retag',
  'lib:current',
  'lib:open',
  'lib:rescan',
  'lib:sync',
  'prompt:getForImage',
  'prompt:index',
  'scan:resume',
  'scan:start',
  'settings:get',
  'settings:set',
  'shell:openExternal',
  'shell:showItemInFolder',
  'thumbs:prefetch',
] as const

/** レンダラーから main へ一方向に送ってよいチャンネル */
export const SEND_CHANNELS = ['ondragstart'] as const

/** main からレンダラーへ届く通知のうち、購読してよいチャンネル */
export const RECEIVE_CHANNELS = [
  'app:download-progress',
  'app:update-available',
  'app:update-downloaded',
  'app:update-not-available',
  'files:progress',
  'prompt:progress',
  'scan:complete',
  'scan:progress',
  'scan:start',
] as const

export type InvokeChannel = (typeof INVOKE_CHANNELS)[number]
export type SendChannel = (typeof SEND_CHANNELS)[number]
export type ReceiveChannel = (typeof RECEIVE_CHANNELS)[number]

const invokeChannels: ReadonlySet<string> = new Set(INVOKE_CHANNELS)
const sendChannels: ReadonlySet<string> = new Set(SEND_CHANNELS)
const receiveChannels: ReadonlySet<string> = new Set(RECEIVE_CHANNELS)

export function isInvokeChannel(channel: unknown): channel is InvokeChannel {
  return typeof channel === 'string' && invokeChannels.has(channel)
}

export function isSendChannel(channel: unknown): channel is SendChannel {
  return typeof channel === 'string' && sendChannels.has(channel)
}

export function isReceiveChannel(channel: unknown): channel is ReceiveChannel {
  return typeof channel === 'string' && receiveChannels.has(channel)
}
