import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { readResumeFile, resumeFileRefusal } from './readResumeFile';

const docx = (text: string) =>
  new File(
    [
      zipSync({
        'word/document.xml': strToU8(`<w:document><w:p><w:t>${text}</w:t></w:p></w:document>`),
      }),
    ],
    'resume.docx',
  );

describe('B809: файл резюме', () => {
  it('читает DOCX', async () => {
    await expect(readResumeFile(docx('Опыт работы'))).resolves.toEqual({
      text: 'Опыт работы',
      fileName: 'resume.docx',
      source: 'text',
    });
  });

  it('берёт PDF и DOCX, остальное отклоняет', () => {
    expect(resumeFileRefusal(docx('x'))).toBeNull();
    expect(resumeFileRefusal(new File(['x'], 'cv.pdf'))).toBeNull();
    expect(resumeFileRefusal(new File(['x'], 'cv.png'))).toBe('Выберите файл PDF или DOCX.');
  });
});
