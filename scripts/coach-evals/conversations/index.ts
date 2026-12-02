import type { ConversationSpec } from '../types';
import { introRoleConversations } from './introRole';
import { letterConversations } from './letter';
import { recallPivotConversations } from './recallPivot';
import { resumeEditConversations } from './resumeEdit';
import { vacancyConversations } from './vacancy';

/** 30 эталонных бесед: по шесть на сценарий. Все персонажи синтетические. */
export const CONVERSATIONS: readonly ConversationSpec[] = [
  ...introRoleConversations,
  ...resumeEditConversations,
  ...vacancyConversations,
  ...letterConversations,
  ...recallPivotConversations,
];
