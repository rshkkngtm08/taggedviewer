export { dbManager } from './connection'
export * from './queries'
export * from './sync'
export type {
  Image,
  ImageTag,
  Settings,
  SmartFolder,
  Tag,
  TagFilter,
  TagGroup,
} from '../../shared/types'

import { dbManager } from './connection'

export default dbManager
