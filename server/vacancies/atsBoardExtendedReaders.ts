import type { UnifiedVacancy } from '../domain/unifiedVacancy';
import {
  asArray,
  buildJsonVacancy,
  fromIso,
  fromLooseDate,
  listOf,
  numeric,
  record,
  text,
  type JsonAdapterContext,
} from './jsonVacancyRecord';
import { mokahrBoardParts } from './atsBoardExternalProviders';

function employer(context: JsonAdapterContext, board: string): string {
  return context.sourceName?.trim() || board;
}

function gemLocation(
  value: unknown,
  detailJob: Record<string, unknown>,
): { location?: string; remote: boolean } {
  const locations = asArray(value) ?? [];
  const names = locations
    .map((item) => {
      const loc = record(item);
      return (
        text(loc.name) || [text(loc.city), text(loc.isoCountry)].filter(Boolean).join(', ')
      ).trim();
    })
    .filter((name, index, all) => name && all.indexOf(name) === index);
  return {
    location: names.join('; ') || undefined,
    remote:
      locations.some((loc) => record(loc).isRemote === true) ||
      /remote/i.test(text(detailJob.locationType)),
  };
}

function gemDescription(job: Record<string, unknown>): string {
  const sections = record(job.jobPostSectionHtml);
  return [text(sections.introHtml), text(job.descriptionHtml), text(sections.outroHtml)]
    .filter(Boolean)
    .join('\n\n');
}

export function readGemBoard(
  payload: unknown,
  context: JsonAdapterContext,
  sourceId: string,
  board: string,
): UnifiedVacancy[] {
  const postings = listOf(payload, (value) =>
    asArray(record(record(record(value).data).oatsExternalJobPostings).jobPostings),
  );
  return postings.map((item) => readGemPosting(item, context, sourceId, board));
}

function readGemPosting(
  item: unknown,
  context: JsonAdapterContext,
  sourceId: string,
  board: string,
): UnifiedVacancy {
  const job = record(item);
  const detailJob = record(job.job);
  const location = gemLocation(job.locations, detailJob);
  const seconds = numeric(job.firstPublishedTsSec);
  const externalId = text(job.extId) || text(job.id);
  return buildJsonVacancy({
    sourceId,
    context,
    externalId,
    title: text(job.title),
    company: employer(context, board),
    location: location.location,
    isRemote: location.remote,
    description: gemDescription(job) || text(job.title),
    skills: [text(record(detailJob.department).name), text(detailJob.teamDisplayName)].filter(
      Boolean,
    ),
    employmentType: text(detailJob.employmentType) || undefined,
    url:
      text(job.publicUrl) ||
      text(job.url) ||
      `https://jobs.gem.com/${encodeURIComponent(board)}/${encodeURIComponent(externalId)}`,
    publishedAt:
      seconds && seconds > 0
        ? new Date(seconds * 1000).toISOString()
        : fromIso(job.firstPublishedTsSec),
  });
}

export function readRipplingBoard(
  payload: unknown,
  context: JsonAdapterContext,
  sourceId: string,
  board: string,
): UnifiedVacancy[] {
  return listOf(payload, (value) => asArray(value) ?? asArray(record(value).jobs)).map((item) => {
    const job = record(item);
    const workLocation = record(job.workLocation);
    const descriptionValue = job.description;
    const description =
      typeof descriptionValue === 'string'
        ? descriptionValue
        : Object.values(record(descriptionValue))
            .filter((part): part is string => typeof part === 'string' && part.length > 0)
            .join('\n\n');
    const id = text(job.uuid) || text(job.id);
    return buildJsonVacancy({
      sourceId,
      context,
      externalId: id,
      title: text(job.name) || text(job.title),
      company: employer(context, board),
      location: text(workLocation.label) || text(job.location) || undefined,
      isRemote: /remote/i.test(text(workLocation.label) || text(job.location)),
      description: description || text(job.name) || text(job.title),
      skills: [text(record(job.department).label)].filter(Boolean),
      employmentType: text(job.employmentType) || text(job.type) || undefined,
      url: text(job.url),
      publishedAt: fromIso(job.createdOn ?? job.createdAt),
    });
  });
}

export function readAvatureBoard(
  payload: unknown,
  context: JsonAdapterContext,
  sourceId: string,
  board: string,
): UnifiedVacancy[] {
  return listOf(payload, asArray).map((item) => {
    const job = record(item);
    return buildJsonVacancy({
      sourceId,
      context,
      externalId: text(job.externalId) || text(job.id),
      title: text(job.title),
      company: employer(context, board),
      location: text(job.location) || undefined,
      isRemote: /remote/i.test(`${text(job.location)} ${text(job.title)}`),
      // The sampled robots.txt allows list paths but disallows job-detail paths.
      description: text(job.description) || text(job.title),
      skills: [],
      url: text(job.url),
      publishedAt: fromLooseDate(job.publishedAt),
    });
  });
}

export function readMokaHRBoard(
  payload: unknown,
  context: JsonAdapterContext,
  sourceId: string,
  board: string,
): UnifiedVacancy[] {
  const data = record(record(payload).data);
  const parts = mokahrBoardParts(board);
  const careersUrl = parts
    ? `https://app.mokahr.com/social-recruitment/${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}`
    : 'https://app.mokahr.com/';
  return listOf(data, (value) => asArray(record(value).jobs))
    .filter(
      (item) => !text(record(item).status) || text(record(item).status).toLowerCase() === 'open',
    )
    .map((item) => {
      const job = record(item);
      const id = text(job.id);
      const locations = (asArray(job.locations) ?? [])
        .map((item) => {
          const location = record(item);
          return [
            text(location.cityName),
            text(location.provinceName),
            text(location.countryDescription) || text(location.country),
          ]
            .filter(Boolean)
            .filter((part, index, all) => all.indexOf(part) === index)
            .join(', ');
        })
        .filter(Boolean);
      const department = text(record(job.department).name);
      const jobFunction = text(record(job.zhineng).name);
      return buildJsonVacancy({
        sourceId,
        context,
        externalId: id,
        title: text(job.title),
        company: employer(context, board),
        location: locations.join('; ') || undefined,
        isRemote: /remote|远程|居家/i.test(locations.join('; ')),
        description: text(job.jobDescription) || text(job.title),
        skills: [department, jobFunction].filter(Boolean),
        employmentType: text(job.employmentType) || undefined,
        url: `${careersUrl}#/job/${encodeURIComponent(id)}`,
        publishedAt: fromLooseDate(job.publishedAt ?? job.openedAt ?? job.createdAt),
      });
    });
}
