import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import MediaModal from '../../src/pages/MediaLibrary/components/MediaModal';
import { useMediaLibrary } from '../../src/pages/MediaLibrary/hooks/useMediaLibrary';
import { mediaService, uploadAndStoreMedia } from '../../src/services/mediaService';

const fx = vi.hoisted(() => ({
  files: [],
  gen: 1,
  alert: vi.fn(),
  saved: vi.fn(),
  upload: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('../../src/hooks/useTranslation', () => ({ useTranslation: () => ({ t: (key) => key }) }));
vi.mock('../../src/services/contactService', () => ({ contactService: {} }));
vi.mock('../../src/services/whatsapp', () => ({ whatsappService: {} }));
vi.mock('../../src/services/tagService', () => ({ tagService: { list: async () => [] } }));
vi.mock('../../src/services/authService', () => ({
  authService: {
    generateUniqueId: (prefix) => prefix + '_fixture_' + crypto.randomUUID(),
    getSessionGeneration: () => fx.gen,
    getState: () => ({ userId: 10, userAuth: { tenant: { id: 8 } } }),
  },
}));
vi.mock('../../src/utils/debug', () => ({ debugLogger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('../../src/utils/common', () => ({
  calculateFileChecksum: async (file) => 'hash-' + file.size,
  getImageDimensions: async () => ({ width: 1, height: 2 }),
}));
vi.mock('../../src/services/apiClient', () => ({ apiClient: { request: fx.upload } }));
vi.mock('../../src/services/dataProvider', () => ({
  getDataProvider: () => ({
    media: {
      list: async ({ checksum }) => fx.files.filter((f) => !checksum || f.checksum === checksum),
      create: fx.create,
      update: fx.update,
      delete: fx.remove,
      getStats: async () => ({}),
    },
  }),
}));
vi.mock('../../src/pages/MediaLibrary/components/TagSelector', () => ({ default: () => null }));

function Fixture({ media }) {
  const library = useMediaLibrary(fx.alert, (k) => k, true);
  return (
    <>
      <input type="file" data-testid="quick" onChange={(e) => library.handleFileSelect(e.target.files)} />
      <MediaModal
        media={media}
        isOpen
        mediaService={mediaService}
        onUpload={library.handleFileSelect}
        showAlert={fx.alert}
        onSave={fx.saved}
        onClose={() => {}}
      />
    </>
  );
}
const pdf = (name = 'item.pdf', data = 'one') => new File([data], name, { type: 'application/pdf' });
const select = (files) =>
  fireEvent.change(document.querySelector('#media-form input[type=file]'), { target: { files } });
const submit = () => fireEvent.submit(document.getElementById('media-form'));
beforeEach(() => {
  vi.resetAllMocks();
  fx.gen = 1;
  fx.files = [];
  fx.upload.mockResolvedValue({ code: 0, data: { id: 27, fileUrl: 'https://media.example.test/asset' } });
  fx.create.mockImplementation(async (f) => {
    fx.files.push(f);
    return f;
  });
});
afterEach(cleanup);

describe('media upload and metadata', () => {
  it('never uses an upload record ID as a library ID and preserves duplicates', async () => {
    const input = { name: 'a.pdf', data: btoa('data'), type: 'application/pdf', checksum: 'abc' };
    const [a, b] = await uploadAndStoreMedia([input, input]);
    expect(typeof a.file.id).toBe('string');
    expect(a.file.id).not.toBe('27');
    expect(b).toEqual({ file: a.file, isDuplicate: true });
    expect(fx.upload).toHaveBeenCalledTimes(1);
    expect(fx.create).toHaveBeenCalledTimes(1);
  });
  it('does not accept a response without a file URL', async () => {
    fx.upload.mockResolvedValueOnce({ data: { id: 27 } });
    await expect(
      uploadAndStoreMedia([{ name: 'bad.pdf', type: 'application/pdf', data: btoa('bad'), checksum: 'a' }])
    ).rejects.toThrow();
    expect(fx.create).not.toHaveBeenCalled();
  });
  it('waits for submit, preserves the original filename and prevents double submit', async () => {
    render(<Fixture />);
    select([pdf()]);
    expect(fx.upload).not.toHaveBeenCalled();
    const field = screen.getByDisplayValue('item.pdf');
    fireEvent.change(field, { target: { value: 'My file' } });
    fireEvent.change(document.getElementById('description'), { target: { value: 'private label' } });
    submit();
    submit();
    await waitFor(() => expect(fx.saved).toHaveBeenCalledTimes(1));
    expect(fx.upload).toHaveBeenCalledTimes(1);
    expect(fx.files[0]).toMatchObject({
      name: 'My file',
      originalName: 'item.pdf',
      description: 'private label',
    });
    expect(fx.alert).toHaveBeenCalledWith(expect.objectContaining({ type: 'success' }));
  });
  it('reports a new direct upload and distinguishes a duplicate without rewriting metadata', async () => {
    render(<Fixture />);
    const quick = screen.getByTestId('quick');
    fireEvent.change(quick, { target: { files: [pdf()] } });
    await waitFor(() => expect(fx.alert).toHaveBeenCalledWith(expect.objectContaining({ type: 'success' })));
    fireEvent.change(quick, { target: { files: [pdf('renamed.pdf')] } });
    await waitFor(() =>
      expect(fx.alert).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'info', message: 'mediaAlreadyExists' })
      )
    );
    expect(fx.upload).toHaveBeenCalledTimes(1);
    expect(fx.files).toHaveLength(1);
    expect(fx.files[0].name).toBe('item.pdf');
    expect(fx.update).not.toHaveBeenCalled();
  });
  it('requires files and never uploads on cancel', () => {
    render(<Fixture />);
    expect(screen.getByText('add').disabled).toBe(true);
    select([pdf()]);
    fireEvent.click(screen.getByText('cancel'));
    expect(fx.upload).not.toHaveBeenCalled();
    expect(fx.saved).not.toHaveBeenCalled();
  });
  it('keeps failed selections for retry and does not upload successful items again', async () => {
    render(<Fixture />);
    fx.upload.mockRejectedValueOnce(new Error('network'));
    select([pdf(), pdf('next.pdf', 'longer')]);
    submit();
    await waitFor(() => expect(fx.files).toHaveLength(1));
    await waitFor(() => expect(fx.alert).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' })));
    expect(fx.saved).not.toHaveBeenCalled();
    expect(screen.queryByDisplayValue('next.pdf')).toBeNull();
    submit();
    await waitFor(() => expect(fx.saved).toHaveBeenCalledOnce());
    expect(fx.files).toHaveLength(2);
    expect(fx.upload).toHaveBeenCalledTimes(3);
  });
  it('does not save into another account after a session change during upload', async () => {
    fx.upload.mockImplementationOnce(async () => {
      fx.gen++;
      return { code: 0, data: { id: 27, fileUrl: 'https://media.example.test/asset' } };
    });
    await expect(
      uploadAndStoreMedia([{ name: 'a.pdf', type: 'application/pdf', data: btoa('test'), checksum: 'a' }])
    ).rejects.toThrow();
    expect(fx.create).not.toHaveBeenCalled();
  });
  it('coalesces concurrent reads of the same file and releases the lock after failure', async () => {
    const input = { name: 'same.pdf', data: btoa('one'), type: 'application/pdf', checksum: 'same' };
    fx.upload.mockRejectedValueOnce(new Error('offline'));
    await expect(uploadAndStoreMedia([input])).rejects.toThrow();
    const [first, second] = await Promise.all([uploadAndStoreMedia([input]), uploadAndStoreMedia([input])]);
    expect(first[0].file.id).toBe(second[0].file.id);
    expect(second[0].isDuplicate).toBe(true);
    expect(fx.create).toHaveBeenCalledTimes(1);
    expect(fx.upload).toHaveBeenCalledTimes(2);
  });
  it('does not submit files selected before a workspace change', () => {
    render(<Fixture />);
    select([pdf()]);
    fx.gen++;
    submit();
    expect(fx.alert).toHaveBeenCalledWith(expect.objectContaining({ message: 'mediaSessionChanged' }));
    expect(fx.upload).not.toHaveBeenCalled();
    expect(fx.saved).not.toHaveBeenCalled();
  });
  it('ignores file events without the upload permission', async () => {
    const { result } = renderHook(() => useMediaLibrary(fx.alert, (k) => k, false));
    expect(await result.current.handleFileSelect([pdf()])).toBeNull();
    expect(fx.upload).not.toHaveBeenCalled();
    expect(fx.create).not.toHaveBeenCalled();
  });
  it('rejects empty files and never reports a success for an invalid selection', async () => {
    render(<Fixture />);
    select([pdf('empty.pdf', '')]);
    submit();
    await waitFor(() => expect(fx.alert).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' })));
    expect(fx.upload).not.toHaveBeenCalled();
    expect(fx.saved).not.toHaveBeenCalled();
  });
  it('uses the created media key for a subsequent provider delete', async () => {
    const [result] = await uploadAndStoreMedia([
      { name: 'document.pdf', data: btoa('data'), type: 'application/pdf', checksum: 'abc' },
    ]);
    expect(result.file.id).toMatch(/^media_fixture_/);
    await mediaService.delete(result.file.id);
    expect(fx.remove).toHaveBeenCalledWith(fx.create.mock.calls[0][0].id);
  });
  it('still edits metadata without uploading a file', async () => {
    render(<Fixture media={{ id: 'existing', name: 'Before', type: 'document', size: 123, tags: [] }} />);
    fireEvent.change(screen.getByDisplayValue('Before'), { target: { value: 'After' } });
    submit();
    await waitFor(() => expect(fx.saved).toHaveBeenCalledOnce());
    expect(fx.update).toHaveBeenCalledWith('existing', expect.objectContaining({ name: 'After' }));
    expect(fx.upload).not.toHaveBeenCalled();
  });
});
