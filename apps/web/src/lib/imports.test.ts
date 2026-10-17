import { describe, expect, it } from 'vitest';
import { uploadForm } from './imports';

describe('uploadForm', () => {
  it('sends the source and the file as text/csv, whatever the browser labelled it', async () => {
    const form = uploadForm(
      'harvest',
      new File(['external_id,date\n'], 'week.csv', { type: 'application/vnd.ms-excel' }),
    );
    const file = form.get('file');

    expect(form.get('source')).toBe('harvest');
    expect(file).toBeInstanceOf(File);
    expect((file as File).name).toBe('week.csv');
    expect((file as File).type).toBe('text/csv');
    expect(await (file as File).text()).toBe('external_id,date\n');
  });
});
