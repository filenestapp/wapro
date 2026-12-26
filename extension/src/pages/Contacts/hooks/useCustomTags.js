import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { debugLogger } from '../../../utils/debug';
import { customTagService } from '../../../services/customTagService';
import { errorText } from '../../../utils/failureText';
import { TagLinkError, tagLinks } from '../../../services/tagLinks';
import { TAG_LINKS_EVENT } from '../../../services/tagLinks/keys';
import { sameName } from '../../../services/tagLinks/compare';

const PROBLEM_TEXTS = {
  notSaved: 'ctTagNotSaved',
  renamed: 'ctTagRenamedBeforeDelete',
  notReady: 'ctTagLinkNotReady',
  notEditable: 'ctTagLinkNotEditable',
  nameTaken: 'ctTagLinkNameTaken',
  full: 'ctTagLinkFull',
  refused: 'ctTagLinkRefused',
};

/**
 * The tags and what can be done with them. A tag can also be kept as a label or list in WhatsApp, see tagLinks.
 */
export const useCustomTags = (setContacts, showAlert, t) => {
  const [tags, setTags] = useState([]);
  const [selectedTag, setSelectedTag] = useState(null);
  const [loadingTags, setLoadingTags] = useState(false);
  const [links, setLinks] = useState(() => tagLinks.getView());

  const customTags = useMemo(() => tags.map(tag => tag.name), [tags]);
  const tagColors = useMemo(() => Object.fromEntries(tags.filter(tag => tag.color).map(tag => [tag.name, tag.color])), [tags]);

  const shown = useRef([]);
  shown.current = tags;

  /** The tags were changed in the background. The filter follows the tag, not its name. */
  const showTags = useCallback(next => {
    const present = shown.current;
    setSelectedTag(selected => {
      const id = present.find(tag => tag.name === selected)?.id;
      return id ? next.find(tag => tag.id === id)?.name ?? null : selected;
    });
    setTags(next);
  }, []);

  const loadCustomTags = useCallback(async () => {
    try {
      setLoadingTags(true);
      await customTagService.migrateFromSettings();
      showTags(await customTagService.list());
    } catch (error) {
      debugLogger.error('Failed to load custom tags:', error);
    } finally {
      setLoadingTags(false);
    }
  }, [showTags]);

  useEffect(() => {
    const update = ({ detail }) => {
      setLinks(tagLinks.getView());
      if (detail?.content) customTagService.list().then(showTags, () => {});
    };
    window.addEventListener(TAG_LINKS_EVENT, update);
    return () => window.removeEventListener(TAG_LINKS_EVENT, update);
  }, [showTags]);

  /** Runs a change and tells the person if it failed. Returns whether it worked. */
  const attempt = useCallback(async (change, failure) => {
    try {
      await change();
      return true;
    } catch (error) {
      debugLogger.error('A tag was not changed:', error);
      const known = error instanceof TagLinkError
        ? (error.creationPending ? 'ctTagCreationPending' : PROBLEM_TEXTS[error.problem]) : undefined;
      showAlert({ title: t('error'), message: known ? t(known) : errorText(error, t, t(failure)), type: 'error' });
      return false;
    }
  }, [showAlert, t]);

  const addTag = useCallback(name => attempt(async () => {
    const trimmed = name?.trim();
    if (!trimmed || (await customTagService.list()).some(tag => sameName(tag.name, trimmed))) return;
    const tag = await customTagService.create({ name: trimmed });
    setTags(present => [...present, tag]);
  }, 'failedToAddTag'), [attempt]);

  const renameTag = useCallback((tag, name) => attempt(async () => {
    const newName = name.trim();
    if (!newName || newName === tag.name) return;
    const update = await tagLinks.rename(tag, newName);
    setTags(present => present.map(other => (other.id === tag.id ? { ...other, name: newName } : other)));
    setSelectedTag(selected => (selected === tag.name ? newName : selected));
    setContacts(update);
  }, 'failedToRenameTag'), [attempt, setContacts]);

  const deleteTag = useCallback((tag, alsoInWhatsApp) => attempt(async () => {
    const { update, isLabelLeft, isDeletionPending } = await tagLinks.remove(tag, alsoInWhatsApp);
    setTags(present => present.filter(other => other.id !== tag.id));
    setSelectedTag(selected => (selected === tag.name ? null : selected));
    setContacts(update);
    if (isLabelLeft || isDeletionPending) showAlert({ title: t('warning'), message: t('ctLabelLeft'), type: 'warning' });
  }, 'failedToDeleteTag'), [attempt, setContacts, showAlert, t]);

  const setTagColor = useCallback((tag, color) => attempt(async () => {
    await customTagService.setColor(tag.id, color);
    setTags(present => present.map(other => (other.id === tag.id ? { ...other, color } : other)));
  }, 'ctTagLinkRefused'), [attempt]);

  const setTagLinked = useCallback((tag, on, isJoined) => attempt(() => tagLinks.setLinked(tag, on, isJoined), 'ctTagLinkRefused'), [attempt]);

  /** People are missing on one side: `true` takes them out on the other one too, `false` puts them back. */
  const answerRemoval = useCallback((tag, side, ids, isRight) => attempt(
    () => (isRight ? tagLinks.apply(tag.id, side, ids) : tagLinks.undo(tag.id, side)), 'ctTagLinkRefused'), [attempt]);

  return {
    tags, customTags, tagColors, links, selectedTag, setSelectedTag, loadingTags, loadCustomTags,
    addTag, renameTag, deleteTag, setTagColor, setTagLinked, answerRemoval,
  };
};
