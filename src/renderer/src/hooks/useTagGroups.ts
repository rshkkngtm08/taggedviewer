import { useState, useCallback } from 'react'
import type { TagGroup } from '../types'
import { ipc } from '../lib/ipc'

export const useTagGroups = () => {
  const [tagGroups, setTagGroups] = useState<TagGroup[]>([])
  const [isGroupModalOpen, setIsGroupModalOpen] = useState(false)
  const [groupToEdit, setGroupToEdit] = useState<TagGroup | null>(null)

  const loadTagGroups = useCallback(async () => {
    setTagGroups(await ipc.db.getTagGroups())
  }, [])

  const openCreateGroup = () => {
    setGroupToEdit(null)
    setIsGroupModalOpen(true)
  }

  const openEditGroup = (group: TagGroup) => {
    setGroupToEdit(group)
    setIsGroupModalOpen(true)
  }

  const saveGroup = async (name: string, tagIds: number[]) => {
    if (groupToEdit) {
      await ipc.db.updateTagGroup(groupToEdit.id, name, tagIds)
    } else {
      await ipc.db.createTagGroup(name, tagIds)
    }
    await loadTagGroups()
  }

  const deleteGroup = async (id: number) => {
    await ipc.db.deleteTagGroup(id)
    await loadTagGroups()
  }

  return {
    tagGroups,
    isGroupModalOpen,
    groupToEdit,
    loadTagGroups,
    openCreateGroup,
    openEditGroup,
    saveGroup,
    deleteGroup,
    closeGroupModal: () => setIsGroupModalOpen(false),
  }
}
