import { APIError } from '../../src/services/apiClient';
import { AUTOMATIC_CONTACT_FIELDS } from '../../src/utils/database/hooks';

type Contact = { id: string; version: number; deleted: boolean; updatedAt: string; contactInfo: any; customData: any };

const isEmpty = (value: any) => value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);
const same = (a: any, b: any) => JSON.stringify(a) === JSON.stringify(b) || (isEmpty(a) && isEmpty(b));
const people = (fields: any) => Object.entries(fields ?? {}).filter(([field]) => !AUTOMATIC_CONTACT_FIELDS.has(field));
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));

/** The contacts of one user with the rules of cloud_contact_service.go and cloud_contact_repository.go. */
export class ContactCloud {
  contacts = new Map<string, Contact>();
  requests: Array<{ method: string; path: string; body: any }> = [];

  add(id: string, customData: any, fields: Partial<Contact> = {}) {
    this.contacts.set(id, copy({ id, version: 1, deleted: false, updatedAt: new Date().toISOString(), contactInfo: { id, name: 'Ann' }, customData, ...fields }));
  }

  /** What the admin portal does. */
  edit(id: string, customData: any) { this.save(this.contacts.get(id)!, { customData }); }
  remove(id: string) { this.save(this.contacts.get(id)!, {}, true); }

  /** To read an ID without a contact of its own the cloud takes the one that lists it as the only other ID of the person. */
  private find = (id: string) => this.contacts.get(id)
    ?? [...this.contacts.values()].find(({ id: own, deleted, contactInfo }) => !deleted && contactInfo.duplicateIds?.join() === id
      && [own, id].some(each => each.endsWith('@c.us')) && [own, id].some(each => each.endsWith('@lid')));

  request = async (path: string, { method = 'GET', body: sent }: any = {}) => {
    const body = sent && copy(sent);
    this.requests.push({ method, path, body });
    if (path.startsWith('/user/sync/contacts')) return { code: 0, data: method === 'GET' ? { contacts: this.all(new URLSearchParams(path.split('?')[1]).get('since') ?? '') } : this.push(body.contacts) };
    const id = method === 'POST' ? body.id : decodeURIComponent(path.split('/').at(-1)!);
    const saved = method === 'GET' ? this.find(id) : this.contacts.get(id);
    if (!saved && method === 'POST') this.add(id, body.customData, { contactInfo: body.contactInfo });
    else if (!saved) throw notFound();
    else if (method === 'PATCH') return { code: 0, data: this.patch(saved, body) };
    else if (saved.deleted && !(method === 'POST' && body.contactInfo.isManual)) throw notFound();
    else if (method === 'DELETE') this.remove(saved.id);
    else if (method === 'POST' && saved.deleted) this.restore(saved, body);
    return { code: 0, data: copy(this.find(id)!) };
  };

  private all = (since: string) => copy([...this.contacts.values()].filter(({ updatedAt }) => updatedAt >= since).map(answer));

  private save(contact: Contact, { contactInfo, customData }: any, deleted = contact.deleted, version = contact.version + 1) {
    Object.assign(contact, copy({
      version, deleted, updatedAt: new Date().toISOString(),
      contactInfo: { ...contact.contactInfo, ...contactInfo }, customData: { ...contact.customData, ...customData },
    }));
  }

  private restore(contact: Contact, body: any) {
    for (const [field, value] of people(contact.customData)) {
      if (field === 'functions' || field === 'isActive') delete contact.customData[field];
      else contact.customData[field] = Array.isArray(value) ? [] : typeof value === 'string' ? '' : null;
    }
    this.save(contact, body, false);
  }

  private patch(contact: Contact, { contactInfo, customData = {}, formerTags, keepDeleted }: any) {
    if (customData.customTags && formerTags) {
      const own: string[] = contact.deleted ? [] : contact.customData.customTags ?? [];
      const kept = own.filter(tag => customData.customTags.includes(tag) || !formerTags.includes(tag));
      customData.customTags = [...kept, ...customData.customTags.filter((tag: string) => !kept.includes(tag) && !formerTags.includes(tag))];
    }
    if (contact.deleted) {
      if (keepDeleted || people(customData).length === 0) throw notFound();
      this.restore(contact, { contactInfo, customData });
      return { ...copy(contact), restored: true };
    }
    const edited = people(customData).some(([field, value]) => !same(value, contact.customData[field]));
    this.save(contact, { contactInfo, customData }, false, contact.version + (edited ? 1 : 0));
    return copy(contact);
  }

  private push(contacts: any[]) {
    const synced: any[] = [];
    const conflicts: any[] = [];
    for (const { id, version, payload } of contacts) {
      const saved = this.contacts.get(id);
      if (!saved) {
        this.add(id, payload.customData, { version, contactInfo: payload.contactInfo });
        synced.push(answer(this.contacts.get(id)!));
      } else if (saved.deleted || version < saved.version) {
        if (saved.deleted && version >= saved.version) saved.version = version + 1;
        conflicts.push(answer(saved));
      } else if (version > saved.version) {
        this.save(saved, payload, false, version);
        synced.push(answer(saved));
      } else if (people(saved.customData).every(([field, value]) => same(value, payload.customData[field]))) {
        const automatic = Object.entries(payload.customData).filter(([field]) => !field.startsWith('lastMessage'));
        const newer = (payload.customData.lastMessageTimestamp ?? 0) >= (saved.customData.lastMessageTimestamp ?? 0);
        this.save(saved, { contactInfo: payload.contactInfo, customData: newer ? payload.customData : Object.fromEntries(automatic) }, false, version);
      } else {
        saved.version += 1;
        conflicts.push(answer(saved));
      }
    }
    return copy({ synced, conflicts });
  }
}

const notFound = () => new APIError('Not found', 404, 404, null, false);
const answer = (contact: Contact) => ({ ...contact, isActive: true });
