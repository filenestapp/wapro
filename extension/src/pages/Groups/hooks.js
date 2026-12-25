import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { authService } from '../../services/authService';
import { contactService } from '../../services/contactService';
import { settingService } from '../../services/settingService';
import { CONTACTS_CHANGED_EVENT } from '../../services/sync/contactSyncManager';
import { TAG_LINKS_EVENT } from '../../services/tagLinks/keys';
import { isCloudSyncEnabled } from '../../services/syncTimeManager';
import whatsappService from '../../services/whatsapp';
import { dbUtils } from '../../utils/database';
import { debugLogger } from '../../utils/debug';
import { sortMembers } from '../../utils/groupMembers';
import { formerGroupsOf, groupSyncKey, syncedGroupsOf } from '../../utils/groupSync';
import { buildGroups, customersById, withCustomers } from './groupsModel';

/** The saved groups, what WhatsApp says about them now, and which of them are switched on for the cloud. */
export function useGroups() {
  const [contacts, setContacts] = useState(null);
  const [failed, setFailed] = useState(false);
  const [infos, setInfos] = useState([]);
  const [choices, setChoices] = useState(() => ({ synced: new Set(), former: new Set() }));
  const isShown = useRef(true);

  // The uploads read these settings on this device too, so the page never shows something else than what is done.
  const readSync = useCallback(async () => {
    const settings = await dbUtils.getSettings();
    if (isShown.current) setChoices({ synced: syncedGroupsOf(settings), former: formerGroupsOf(settings) });
  }, []);

  const reload = useCallback(async () => {
    try {
      const saved = await contactService.list();
      await readSync();
      if (!isShown.current) return;
      setContacts(saved);
      setFailed(false);
    } catch (error) {
      debugLogger.error('Failed to load the groups:', error);
      if (isShown.current) setFailed(true);
    }
  }, [readSync]);

  useEffect(() => {
    isShown.current = true;
    reload();
    whatsappService.request('GET_GROUPS', {}).then((answer) => {
      if (isShown.current && Array.isArray(answer)) setInfos(answer);
    }).catch((error) => debugLogger.warn('WhatsApp does not tell about the groups:', error));
    // Tags that were changed in WhatsApp
    const onTagsChanged = ({ detail }) => { if (detail?.content) reload(); };
    window.addEventListener(CONTACTS_CHANGED_EVENT, reload);
    window.addEventListener(TAG_LINKS_EVENT, onTagsChanged);
    return () => {
      isShown.current = false;
      window.removeEventListener(CONTACTS_CHANGED_EVENT, reload);
      window.removeEventListener(TAG_LINKS_EVENT, onTagsChanged);
    };
  }, [reload]);

  const updateInfo = useCallback((info) => {
    if (isShown.current && info?.id) setInfos((all) => [...all.filter(({ id }) => id !== info.id), info]);
  }, []);

  /** Only what comes in from now on is uploaded. */
  const setSynced = useCallback(async (groupId, on) => {
    try {
      await settingService.set(groupSyncKey(groupId), on ? { on, since: Math.floor(Date.now() / 1000) } : { on });
    } finally {
      await readSync();
    }
  }, [readSync]);

  const groups = useMemo(() => buildGroups(contacts, infos, choices.synced, choices.former), [contacts, infos, choices]);
  const customers = useMemo(() => customersById(contacts), [contacts]);
  return { groups, customers, loading: !contacts && !failed, failed, reload, updateInfo, setSynced };
}

/** The members of the group that is open. An answer for a group that is not open any more is ignored. */
export function useMembers(groupId, customers, onInfo) {
  const [state, setState] = useState({});
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setState({});
    if (!groupId) return undefined;
    let isCurrent = true;
    whatsappService.request('GET_GROUP_PARTICIPANTS', { groupId }).then((members) => {
      if (isCurrent) setState({ groupId, members: sortMembers(members) });
    }).catch((error) => {
      debugLogger.error('Failed to get group members:', error);
      if (isCurrent) setState({ groupId, failed: true });
    }).then(async () => {
      // Reading the members also makes WhatsApp load what it knows about the group.
      const [info] = (isCurrent && await whatsappService.request('GET_GROUPS', { groupId })) || [];
      if (isCurrent) onInfo(info);
    }).catch((error) => debugLogger.warn('WhatsApp does not tell about the group:', error));
    return () => { isCurrent = false; };
  }, [groupId, attempt, onInfo]);

  const current = state.groupId === groupId ? state : {};
  const members = useMemo(() => (current.members ? withCustomers(current.members, customers) : null), [current.members, customers]);
  return { members, failed: !!current.failed, retry: useCallback(() => setAttempt((n) => n + 1), []) };
}

/** Whether anything is uploaded at all: signed in, and Cloud Sync is on and part of the plan. */
export function useCloudSyncOn() {
  const [isOn, setIsOn] = useState(false);
  useEffect(() => {
    let isCurrent = true;
    const read = async () => {
      const enabled = await isCloudSyncEnabled().catch(() => false);
      if (isCurrent) setIsOn(enabled && authService.isAuthenticated());
    };
    read();
    const events = ['auth:session-changed', 'billing:subscription-updated'];
    events.forEach((event) => window.addEventListener(event, read));
    return () => {
      isCurrent = false;
      events.forEach((event) => window.removeEventListener(event, read));
    };
  }, []);
  return isOn;
}
