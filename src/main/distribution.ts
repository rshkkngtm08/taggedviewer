/**
 * MSIX (Microsoft Store) 版として動いているか。
 *
 * Store 版の更新は Store が配信する。electron-updater は AppX / MSIX を扱えないため、
 * そのまま動かすと NSIS のインストーラーを落として別のコピーを入れてしまう。
 * `process.windowsStore` は MSIX として起動したときだけ true になる。
 */
export function isStoreManaged(packaged: boolean, windowsStore: boolean | undefined): boolean {
  return packaged && windowsStore === true
}
