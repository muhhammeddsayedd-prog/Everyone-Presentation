import assert from 'node:assert/strict';
import test from 'node:test';
import { unzipSync, strFromU8 } from 'fflate';
import type { Actor } from '@eps/domain';
import type { PresentationOperations, PresentationVersion } from '../../packages/domain/src/presentation-types.ts';
import { reviewFromRenderSnapshot } from '../../packages/domain/src/presentation.ts';
import { composeCastingDeck } from '../../packages/templates/versions/1.2.0/compose-casting.ts';
import { imageSize } from '../../packages/templates/versions/1.2.0/pptx.ts';
import { clearPptxCache, versionPptx, PPTX_MIME } from '../../apps/web/lib/presentation-pptx.ts';
import { presentationVersionFixture } from '../fixtures/presentation.ts';
import { editorialPresentation } from '../fixtures/editorial-snapshot.ts';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/client/validators/ajv';
import { createStudioMcpServer, invokeMcpTool, type McpServices } from '../../apps/web/lib/mcp.ts';
import { syntheticMcpStudio } from '../fixtures/mcp-capabilities.ts';
import { presentationId } from '../fixtures/presentation.ts';

// The fixtures reuse one version id with different templates (a real saved version never changes): start each test cold.
test.beforeEach(() => clearPptxCache());
const actor = { id: 'synthetic-actor' } as unknown as Actor;
const mcpActor = { principal_id: presentationId(52) };
function service(version: PresentationVersion, images: Map<string, Uint8Array>, mimes: Map<string, string>, reads: string[] = []) {
  return {
    getVersion: async (_actor: Actor, id: string) => { assert.equal(id, version.id); return version; },
    // m65: the version read once for the deck is passed to every image read (no version read per image).
    getVersionMediaContent: async (_actor: Actor, id: string, asset: string, known?: PresentationVersion) => { assert.equal(id, version.id); assert.equal(known, version); reads.push(asset); return { bytes: images.get(asset)!, mimeType: mimes.get(asset)! }; },
  } as unknown as PresentationOperations;
}
function ready() {
  const { snapshot, images } = editorialPresentation(); const version = { ...presentationVersionFixture(snapshot), status: 'ready' as const };
  return { snapshot, images, version, mimes: new Map(snapshot.asset_inventory.map(asset => [asset.asset_id, asset.mime_type])) };
}

test('editable PowerPoint: 13.333×7.5 in, one native slide per composed page, real text, separate images and video links', async () => {
  const { snapshot, images, version, mimes } = ready(); const reads: string[] = [];
  const { bytes, filename } = await versionPptx(actor, version.id, service(version, images, mimes, reads), 'https://studio.example.invalid');
  assert.match(filename, /\.pptx$/u); assert.equal(PPTX_MIME, 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
  const files = unzipSync(bytes); const deck = composeCastingDeck(reviewFromRenderSnapshot(snapshot));
  const slides = Object.keys(files).filter(name => /^ppt\/slides\/slide\d+\.xml$/u.test(name)).sort((a, b) => Number(a.match(/\d+/u)) - Number(b.match(/\d+/u)));
  assert.equal(slides.length, deck.pages.length);
  assert.match(strFromU8(files['ppt/presentation.xml']), /<p:sldSz cx="12192000" cy="6858000"/u);
  const xml = slides.map(name => strFromU8(files[name]));
  // Editable: every page has native text runs; no slide is a single full-bleed picture.
  for (const slide of xml) assert.match(slide, /<a:t>/u);
  assert.ok(xml.every(slide => !/<p:pic>[\s\S]*<a:off x="0" y="0"\/>\s*<a:ext cx="12192000" cy="6858000"\/>/u.test(slide)));
  assert.match(xml[2], /Cast Selection\./u); assert.match(xml.join(''), /THANK YOU!/u);
  assert.match(xml.join(''), /typeface="General Sans Semibold"/u); assert.match(xml.join(''), /typeface="General Sans Light"/u);
  const pictures = xml.reduce((sum, slide) => sum + (slide.match(/<p:pic>/gu) ?? []).length, 0);
  const expectedPictures = deck.pages.reduce((sum, page) => sum + page.elements.filter(element => element.kind === 'image').length, 0);
  assert.equal(pictures, expectedPictures);
  const rels = Object.keys(files).filter(name => /^ppt\/slides\/_rels\/slide\d+\.xml\.rels$/u.test(name)).map(name => strFromU8(files[name])).join('');
  assert.equal((rels.match(/presentations\/versions\/[^"]+\/media\//gu) ?? []).length, 4);
  // Highlighted notes are native text highlight, not a drawn banner.
  assert.match(xml.join(''), /<a:highlight><a:srgbClr val="FFFB00"\/><\/a:highlight>/u);
  assert.deepEqual([...new Set(reads)].sort(), [...new Set(deck.pages.flatMap(page => page.elements.flatMap(element => element.kind === 'image' && element.source.type === 'asset' ? [element.source.asset_id] : [])))].sort());
});

test('PowerPoint is built from the frozen version before its PDF render finishes; refused for failed versions and retained 1.0/1.1 templates', async () => {
  const { images, version, mimes } = ready();
  // c15: the deck needs only the version's frozen data, so a queued or rendering version gives the same slides as when ready.
  const done = await versionPptx(actor, version.id, service(version, images, mimes), 'https://studio.example.invalid', 'pptx', { cacheKey: null });
  const slidesOf = (bytes: Uint8Array) => { const files = unzipSync(bytes); return Object.keys(files).filter(name => /^ppt\/slides\/slide\d+\.xml$/u.test(name)).sort().map(name => strFromU8(files[name])); };
  for (const status of ['queued', 'rendering'] as const) {
    const early = await versionPptx(actor, version.id, service({ ...version, status, pdf_asset_id: null, manifest_asset_id: null, ready_at: null }, images, mimes), 'https://studio.example.invalid', 'pptx', { cacheKey: null });
    assert.deepEqual(slidesOf(early.bytes), slidesOf(done.bytes), status); assert.equal(early.slide_count, done.slide_count);
  }
  await assert.rejects(versionPptx(actor, version.id, service({ ...version, status: 'failed', failure_code: 'PDF_INVALID' }, images, mimes), 'https://studio.example.invalid'), { code: 'PRESENTATION_NOT_READY' });
  const legacy = structuredClone(version); legacy.render_context.template.version = '1.1.0';
  await assert.rejects(versionPptx(actor, version.id, service(legacy, images, mimes), 'https://studio.example.invalid'), { code: 'PPTX_TEMPLATE_UNSUPPORTED' });
});

test('Claude/MCP download_version_pptx builds under the acting user and returns only the signed-in in-app link', async () => {
  const { images, version, mimes } = ready(); const reads: string[] = []; const acting: unknown[] = [];
  const base = service(version, images, mimes, reads) as unknown as Record<string, (...args: unknown[]) => unknown>;
  const presentation = { getVersion: (...args: unknown[]) => { acting.push(args[0]); return base.getVersion(...args); },
    getVersionMediaContent: (...args: unknown[]) => { acting.push(args[0]); return base.getVersionMediaContent(...args); } } as unknown as PresentationOperations;
  const services = { presentation, studio: syntheticMcpStudio(mcpActor.principal_id) } as unknown as McpServices;
  const server = createStudioMcpServer(mcpActor, services); const client = new Client({ name: 'eps-pptx-protocol', version: '1.0.0' });
  const [a, b] = InMemoryTransport.createLinkedPair(); await server.connect(a); await client.connect(b);
  try {
    const tool = (await client.listTools()).tools.find(item => item.name === 'download_version_pptx'); assert.ok(tool, 'tool advertised');
    const result = await client.callTool({ name: 'download_version_pptx', arguments: { version_id: version.id } }); assert.equal(result.isError, undefined);
    type Schema = Parameters<AjvJsonSchemaValidator['getValidator']>[0];
    assert.equal(new AjvJsonSchemaValidator().getValidator(tool.outputSchema as Schema)(result.structuredContent).valid, true);
    const data = (result.structuredContent as { data: Record<string, unknown> }).data;
    const deck = composeCastingDeck(reviewFromRenderSnapshot(editorialPresentation().snapshot));
    assert.equal(data.download_url, `http://127.0.0.1:3000/api/v1/versions/${version.id}/pptx/content`); assert.equal(data.access, 'signed_in_session');
    assert.equal(data.slide_count, deck.pages.length); assert.equal(data.template_version, '1.2.0'); assert.ok((data.size_bytes as number) > 10_000);
    assert.ok(acting.length > 1 && acting.every(item => item === mcpActor), 'every read acts as the MCP user');
    // Retained templates and unfinished versions are refused with their domain codes.
    const legacy = structuredClone(version); legacy.render_context.template.version = '1.1.0';
    const refused = await invokeMcpTool('download_version_pptx', { version_id: version.id }, mcpActor, { ...services, presentation: service(legacy, images, mimes) });
    assert.equal((refused.structuredContent as { error: { code: string } }).error.code, 'PPTX_TEMPLATE_UNSUPPORTED');
    const failed = await invokeMcpTool('download_version_pptx', { version_id: version.id }, mcpActor, { ...services, presentation: service({ ...version, status: 'failed', failure_code: 'PDF_INVALID' }, images, mimes) });
    assert.equal((failed.structuredContent as { error: { code: string } }).error.code, 'PRESENTATION_NOT_READY');
  } finally { await client.close(); await server.close(); }
});

test('image header sizes match the frozen inventory for PNG and JPEG', () => {
  const { snapshot, images } = ready();
  for (const asset of snapshot.asset_inventory.filter(item => images.has(item.asset_id))) assert.deepEqual(imageSize(images.get(asset.asset_id)!), [asset.width, asset.height]);
  assert.throws(() => imageSize(new Uint8Array([1, 2, 3, 4, 5, 6])), /PPTX_IMAGE_UNSUPPORTED/u);
});

test('editable PowerPoint for template 1.3.0: one native slide per slot page, only provided facts, people side by side', async () => {
  const { composeCastingDeck: composeSlots } = await import('../../packages/templates/versions/1.3.0/compose-casting.ts');
  const { snapshot, images } = editorialPresentation('cover', '1.3.0'); const version = { ...presentationVersionFixture(snapshot), status: 'ready' as const };
  const mimes = new Map(snapshot.asset_inventory.map(asset => [asset.asset_id, asset.mime_type]));
  const built = await versionPptx(actor, version.id, service(version, images, mimes), 'https://studio.example.invalid');
  assert.equal(built.template_version, '1.3.0');
  const deck = composeSlots(reviewFromRenderSnapshot(snapshot));
  const files = unzipSync(built.bytes); const slides = Object.keys(files).filter(name => /^ppt\/slides\/slide\d+\.xml$/u.test(name));
  assert.equal(slides.length, deck.pages.length); assert.equal(built.slide_count, deck.pages.length);
  assert.ok(deck.pages.some(page => page.layout === 'cast_group_detail'));
  const text = slides.map(name => strFromU8(files[name])).join('');
  assert.doesNotMatch(text, /Not provided/u);
});

test('editable PowerPoint for template 1.4.0: the 35 Floward-structured pages, portraits as native pictures, no facts or links', async () => {
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const { composeCastingDeck: composeReference } = await import('../../packages/templates/versions/1.4.0/compose-casting.ts');
  const { floward } = await import('../fixtures/reference-review.ts'); const { referenceSnapshot } = await import('../fixtures/reference-snapshot.ts');
  const { snapshot, images } = referenceSnapshot(floward(), 3); const version = { ...presentationVersionFixture(snapshot), status: 'ready' as const };
  const mimes = new Map(snapshot.asset_inventory.map(asset => [asset.asset_id, asset.mime_type])); const reads: string[] = [];
  const built = await versionPptx(actor, version.id, service(version, images, mimes, reads), 'https://studio.example.invalid');
  assert.equal(built.template_version, '1.4.0'); assert.equal(built.slide_count, 35);
  const deck = composeReference(reviewFromRenderSnapshot(snapshot), { versionNumber: 3 });
  const files = unzipSync(built.bytes); const slides = Object.keys(files).filter(name => /^ppt\/slides\/slide\d+\.xml$/u.test(name)).sort((a, b) => Number(a.match(/\d+/u)) - Number(b.match(/\d+/u)));
  assert.equal(slides.length, deck.pages.length);
  const xml = slides.map(name => strFromU8(files[name]));
  assert.match(xml[0], /Floward Launch/u); assert.match(xml[0], /Pending Availability\./u);
  assert.match(xml[2], /Cast Shortlist\./u); assert.match(xml[2], /Mother’s Birthday \| Front Door \| Delivery Guy\./u); assert.match(xml[2], />Main</u); assert.match(xml[2], />Backup</u);
  assert.match(xml[32], /Missing\./u); assert.match(xml[34], /THANK YOU!/u);
  assert.doesNotMatch(xml.join(''), /Not provided|Watch original introduction|hlinkClick/u);
  // Portraits are native pictures (one per drawn person or silhouette) and only the drawn assets were read.
  assert.equal(xml.reduce((sum, page) => sum + (page.match(/<p:pic>/gu)?.length ?? 0), 0), deck.pages.flatMap(page => page.elements).filter(element => element.kind === 'image').length);
  assert.deepEqual(new Set(reads), new Set(deck.pages.flatMap(page => page.elements.flatMap(element => element.kind === 'image' && element.source.type === 'asset' ? [element.source.asset_id] : []))));
  mkdirSync('.local/cycle7/visual/out', { recursive: true }); writeFileSync('.local/cycle7/visual/out/deck.pptx', built.bytes);
});

test('editable PowerPoint for template 1.4.1: 1.4.0 pages plus each person\'s name, age and height as centred native text', async () => {
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const { composeCastingDeck: composeCaptioned } = await import('../../packages/templates/versions/1.4.1/compose-casting.ts');
  const { captionedShowcase, LONG_NAME } = await import('../fixtures/captioned-review.ts'); const { referenceSnapshot } = await import('../fixtures/reference-snapshot.ts');
  const { snapshot, images } = referenceSnapshot(captionedShowcase(), 3); const version = { ...presentationVersionFixture(snapshot), status: 'ready' as const };
  const mimes = new Map(snapshot.asset_inventory.map(asset => [asset.asset_id, asset.mime_type])); const reads: string[] = [];
  const built = await versionPptx(actor, version.id, service(version, images, mimes, reads), 'https://studio.example.invalid');
  assert.equal(built.template_version, '1.4.1'); assert.equal(built.slide_count, 19);
  const deck = composeCaptioned(reviewFromRenderSnapshot(snapshot), { versionNumber: 3 });
  const files = unzipSync(built.bytes); const slides = Object.keys(files).filter(name => /^ppt\/slides\/slide\d+\.xml$/u.test(name)).sort((a, b) => Number(a.match(/\d+/u)) - Number(b.match(/\d+/u)));
  assert.equal(slides.length, deck.pages.length);
  const xml = slides.map(name => strFromU8(files[name]));
  // Name and "age | height" are two centred paragraphs of one text box under the portrait.
  assert.match(xml[2], /<a:pPr[^>]*algn="ctr"[^>]*>.*?Omar Haddad<\/a:t>.*?<a:pPr[^>]*algn="ctr"[^>]*>.*?34 \| 173<\/a:t>/su);
  assert.match(xml[3], /Khalid Al-Mansour/u); assert.match(xml[3], /45 \| 182 cm/u); assert.match(xml[3], /41 \| 180</u);
  assert.match(xml[6], new RegExp(LONG_NAME, 'u')); assert.match(xml[9], /40-50 \| 5&apos;11&quot;|40-50 \| 5'11"/u);
  const leaked = xml.join('').match(/.{0,80}(?:Not provided|weight|kg<|Units not stated|hlinkClick).{0,20}/u); assert.equal(leaked?.[0] ?? null, null);
  assert.equal(xml.reduce((sum, page) => sum + (page.match(/<p:pic>/gu)?.length ?? 0), 0), deck.pages.flatMap(page => page.elements).filter(element => element.kind === 'image').length);
  if (process.env.EPS_TEMPLATE_EVIDENCE_DIR) { mkdirSync(process.env.EPS_TEMPLATE_EVIDENCE_DIR, { recursive: true }); writeFileSync(`${process.env.EPS_TEMPLATE_EVIDENCE_DIR}/deck-1.4.1.pptx`, built.bytes); }
});

test('editable PowerPoint for template 1.4.3: a framed portrait is the same source rectangle as the HTML/PDF crop', async () => {
  const { composeCastingDeck: composeFramed } = await import('../../packages/templates/versions/1.4.3/compose-casting.ts');
  const { cropRect } = await import('../../packages/templates/versions/1.4.3/framing.ts');
  const { framedTemplate, referenceReview } = await import('../fixtures/reference-review.ts'); const { referenceSnapshot } = await import('../fixtures/reference-snapshot.ts');
  const review = referenceReview([{ name: 'Lead', slots: [[{ position: 'main', portrait: 'frame', name: 'Synthetic Lead' }]] }, { name: 'Friend', slots: [[{ position: 'main', portrait: 'frame', name: 'Synthetic Friend' }]] }], { template: framedTemplate, logo: true });
  review.presentation!.slides[0].portrait = { ...review.presentation!.slides[0].portrait!, framing: 'manual', zoom: 1500, focal: [300, 200] };
  review.presentation!.slides[1].portrait = { ...review.presentation!.slides[1].portrait!, framing: 'auto', subject: { face: [400, 250, 200, 120], eyes: [[450, 300], [550, 300]] } };
  const { snapshot, images } = referenceSnapshot(review, 3); const version = { ...presentationVersionFixture(snapshot), status: 'ready' as const };
  const mimes = new Map(snapshot.asset_inventory.map(asset => [asset.asset_id, asset.mime_type]));
  const built = await versionPptx(actor, version.id, service(version, images, mimes), 'https://studio.example.invalid');
  assert.equal(built.template_version, '1.4.3');
  const deck = composeFramed(reviewFromRenderSnapshot(snapshot), { versionNumber: 3 });
  const files = unzipSync(built.bytes); const xml = Object.keys(files).filter(name => /^ppt\/slides\/slide\d+\.xml$/u.test(name)).map(name => strFromU8(files[name])).join('');
  for (const name of ['Synthetic Lead', 'Synthetic Friend']) {
    const element = deck.pages.flatMap(page => page.elements).find(item => item.kind === 'image' && item.alt === `${name}, presentation picture`);
    assert.ok(element && element.kind === 'image' && element.zoom !== undefined && element.zoom > 1 && element.natural);
    const crop = cropRect(element.natural, element.box[2] / element.box[3], element.focal, element.zoom); const [width, height] = element.natural;
    const pic = new RegExp(`<p:pic>(?:(?!</p:pic>).)*descr="${name}, presentation picture"(?:(?!</p:pic>).)*</p:pic>`, 'su').exec(xml)?.[0];
    const rect = /<a:srcRect l="(-?\d+)" r="(-?\d+)" t="(-?\d+)" b="(-?\d+)"\/>/u.exec(pic ?? '');
    assert.ok(rect, `${name}: picture with a source rectangle`);
    const [l, r, t, b] = rect.slice(1).map(Number);
    assert.ok(Math.abs(l - crop.x / width * 1e5) <= 2 && Math.abs(t - crop.y / height * 1e5) <= 2, `${name}: crop origin`);
    assert.ok(Math.abs(1e5 - l - r - crop.w / width * 1e5) <= 3 && Math.abs(1e5 - t - b - crop.h / height * 1e5) <= 3, `${name}: crop size`);
  }
});

test('editable PowerPoint for template 1.4.4: every person on a slot slide is one picture with their caption', async () => {
  const { gridTemplate, referenceReview } = await import('../fixtures/reference-review.ts'); const { referenceSnapshot } = await import('../fixtures/reference-snapshot.ts');
  const people = Array.from({ length: 9 }, (_, n) => ({ position: (n === 0 ? 'main' : 'option') as 'main' | 'option', portrait: 'frame' as const, name: `Synthetic Person ${n + 1}` }));
  const review = referenceReview([{ name: 'Lead', slots: [people] }], { template: gridTemplate, logo: true });
  for (const slide of review.presentation!.slides) if (slide.portrait) slide.portrait = { ...slide.portrait, framing: 'manual', zoom: 1000 };
  const { snapshot, images } = referenceSnapshot(review, 2); const version = { ...presentationVersionFixture(snapshot), status: 'ready' as const };
  const mimes = new Map(snapshot.asset_inventory.map(asset => [asset.asset_id, asset.mime_type]));
  const built = await versionPptx(actor, version.id, service(version, images, mimes), 'https://studio.example.invalid');
  assert.equal(built.template_version, '1.4.4');
  const files = unzipSync(built.bytes); const slides = Object.keys(files).filter(name => /^ppt\/slides\/slide\d+\.xml$/u.test(name));
  assert.equal(slides.length, 3, 'cover, one slot page with nine people, closing');
  const xml = slides.map(name => strFromU8(files[name])).join('');
  for (let n = 1; n <= 9; n += 1) { assert.ok(xml.includes(`descr="Synthetic Person ${n}, presentation picture"`), `picture ${n}`); assert.ok(xml.includes(`Synthetic Person ${n}<`), `caption ${n}`); }
});

// Cycle 15 (D5): the download right after an export (same user, same version) is served from the short-lived build
// cache: the version is read again under that user's access, but no image is read and nothing is built twice.
test('a second PowerPoint build of the same version for the same user reuses the deck, after re-reading the version', async () => {
  const { version, images, mimes } = ready(); const reads: string[] = []; let versionReads = 0;
  const base = service(version, images, mimes, reads);
  const counted = { ...base, getVersion: async (...args: Parameters<PresentationOperations['getVersion']>) => { versionReads++; return base.getVersion(...args); } } as unknown as PresentationOperations;
  const first = await versionPptx(actor, version.id, counted, 'https://studio.example.invalid');
  const imageReads = reads.length; assert.ok(imageReads > 0);
  const second = await versionPptx(actor, version.id, counted, 'https://studio.example.invalid');
  assert.equal(second.bytes, first.bytes); assert.equal(reads.length, imageReads, 'no image was read again'); assert.equal(versionReads, 2, 'access is checked again');
  const other = await versionPptx({ principal_id: 'someone-else' } as unknown as Actor, version.id, counted, 'https://studio.example.invalid');
  assert.notEqual(other.bytes, first.bytes, 'another user is never served from the first user build');
});

/** A nine-person slot (two rows) in one lane, as a ready version and its editable PowerPoint slide XML. */
async function slotPptx(template: 'fixedGridTemplate' | 'finalLabelsTemplate', output: 'shortlist' | 'selection' | 'final') {
  // Each lane reuses the fixture's version id; a real version id names one immutable deck, so clear the build cache.
  clearPptxCache();
  const fixtures = await import('../fixtures/reference-review.ts'); const { referenceSnapshot } = await import('../fixtures/reference-snapshot.ts');
  const people = Array.from({ length: 9 }, (_, n) => ({ position: (n === 0 ? 'main' : n === 8 ? 'backup' : 'option') as 'main' | 'option' | 'backup', portrait: 'frame' as const, name: `Given${'ABCDEFGHI'[n]} Middle Family${'ABCDEFGHI'[n]}` }));
  const review = fixtures.referenceReview([{ name: 'Lead', slots: [people] }], { template: fixtures[template], logo: true, output });
  for (const slide of review.presentation!.slides) if (slide.portrait) slide.portrait = { ...slide.portrait, framing: 'manual', zoom: 1000 };
  const { snapshot, images } = referenceSnapshot(review, 2); const version = { ...presentationVersionFixture(snapshot), status: 'ready' as const };
  const mimes = new Map(snapshot.asset_inventory.map(asset => [asset.asset_id, asset.mime_type]));
  const built = await versionPptx(actor, version.id, service(version, images, mimes), 'https://studio.example.invalid');
  const files = unzipSync(built.bytes); const slides = Object.keys(files).filter(name => /^ppt\/slides\/slide\d+\.xml$/u.test(name));
  return { built, slides, xml: slides.map(name => strFromU8(files[name])).join('') };
}
const runText = (xml: string, text: string) => new RegExp(`<a:rPr[^>]*sz="([0-9]+)"[^>]*>(?:(?!</a:r>).)*<a:t>${text}</a:t>`, 'su').exec(xml)?.[1] ?? null;

test('editable PowerPoint for template 1.4.6: every person labelled with their position, full names at 12 pt on two rows', async () => {
  for (const output of ['shortlist', 'final'] as const) {
    const { built, slides, xml } = await slotPptx('fixedGridTemplate', output);
    assert.equal(built.template_version, '1.4.6'); assert.equal(slides.length, 3, 'cover, one slot page with nine people, closing');
    assert.ok(xml.includes('<a:t>Main</a:t>') && xml.includes('<a:t>Option</a:t>') && xml.includes('<a:t>Backup</a:t>'), `1.4.6 labels every lane (${output})`);
    for (const n of 'ABCDEFGHI') { assert.ok(xml.includes(`descr="Given${n} Middle Family${n}, presentation picture"`)); assert.ok(xml.includes(`<a:t>Given${n} Middle Family${n}</a:t>`), `full name ${n}`); }
    assert.equal(runText(xml, 'GivenA Middle FamilyA'), '1200');
  }
});

test('editable PowerPoint for template 1.4.7: labels only in Final, short names at 10.5 pt on two rows, full names in the picture description', async () => {
  for (const output of ['shortlist', 'selection', 'final'] as const) {
    const { built, slides, xml } = await slotPptx('finalLabelsTemplate', output);
    assert.equal(built.template_version, '1.4.7'); assert.equal(slides.length, 3, 'cover, one slot page with nine people, closing');
    const labels = (xml.match(/<a:t>(?:Main|Option|Backup)<\/a:t>/gu) ?? []).length;
    assert.equal(labels, output === 'final' ? 9 : 0, `labels in ${output}`);
    for (const n of 'ABCDEFGHI') {
      assert.ok(xml.includes(`descr="Given${n} Middle Family${n}, presentation picture"`), `full name kept in the description (${n})`);
      assert.ok(xml.includes(`<a:t>Given${n} Family${n}</a:t>`), `short name ${n}`); assert.ok(!xml.includes(`<a:t>Given${n} Middle Family${n}</a:t>`));
    }
    assert.equal(runText(xml, 'GivenA FamilyA'), '1050');
  }
});

for (const [label, templateName] of [['1.4.5', 'copiesTemplate'], ['1.4.6', 'fixedGridTemplate']] as const) {
  test(`editable PowerPoint for template ${label}: every person on a slot slide is one picture with their caption`, async () => {
    const fixtures = await import('../fixtures/reference-review.ts'); const { referenceSnapshot } = await import('../fixtures/reference-snapshot.ts');
    const people = Array.from({ length: 6 }, (_, n) => ({ position: (n === 0 ? 'main' : 'option') as 'main' | 'option', portrait: 'frame' as const, name: `Synthetic Person ${n + 1}` }));
    const review = fixtures.referenceReview([{ name: 'Lead', slots: [people] }], { template: fixtures[templateName], logo: true });
    const { snapshot, images } = referenceSnapshot(review, 2); const version = { ...presentationVersionFixture(snapshot), status: 'ready' as const };
    const mimes = new Map(snapshot.asset_inventory.map(asset => [asset.asset_id, asset.mime_type])); const reads: string[] = [];
    const built = await versionPptx(actor, version.id, service(version, images, mimes, reads), 'https://studio.example.invalid', 'pptx', { cacheKey: null });
    assert.equal(built.template_version, label);
    const files = unzipSync(built.bytes); const slides = Object.keys(files).filter(name => /^ppt\/slides\/slide\d+\.xml$/u.test(name));
    assert.equal(slides.length, built.slide_count); assert.ok(slides.length >= 3, 'cover, the slot page and closing');
    const xml = slides.map(name => strFromU8(files[name])).join('');
    for (let n = 1; n <= 6; n += 1) { assert.ok(xml.includes(`descr="Synthetic Person ${n}, presentation picture"`), `picture ${n}`); assert.ok(xml.includes(`Synthetic Person ${n}<`), `caption ${n}`); }
    assert.ok(reads.length > 0, 'pictures are read from the version');
  });
}

/** In-memory export cache (m72 bucket), as the central service answers it. */
function cached(base: PresentationOperations) {
  const store = new Map<string, Uint8Array>(); const log: string[] = [];
  return { store, log, service: { ...base,
    readExportCache: async (_actor: Actor, versionId: string, name: string) => { log.push(`read:${name}`); return store.get(`${versionId}/${name}`) ?? null; },
    writeExportCache: async (_actor: Actor, versionId: string, name: string, bytes: Uint8Array) => { log.push(`write:${name}`); if (store.has(`${versionId}/${name}`)) return false; store.set(`${versionId}/${name}`, bytes); return true; },
  } as PresentationOperations };
}

test('c15 deck cache: built once per version, reused by later PowerPoint and Keynote downloads without reading a picture', async () => {
  const { exportCacheName, exportCacheKey, PPTX_BUILDER } = await import('../../apps/web/lib/export-cache.ts');
  const { images, version, mimes } = ready(); const reads: string[] = []; const key = Buffer.alloc(32, 7);
  const cache = cached(service(version, images, mimes, reads)); const deferred: (() => Promise<unknown>)[] = [];
  const first = await versionPptx(actor, version.id, cache.service, 'https://studio.example.invalid', 'pptx', { cacheKey: key, defer: task => { deferred.push(task); } });
  assert.equal(first.cached, false); assert.ok(reads.length > 0); assert.equal(deferred.length, 1, 'the cache write is handed to the caller to run after the response');
  await Promise.all(deferred.map(task => task()));
  const name = exportCacheName(key, version.id, version.render_context.template, 'https://studio.example.invalid'); assert.match(name, new RegExp(`^${PPTX_BUILDER}-[A-Za-z0-9_-]{43}$`, 'u'));
  assert.deepEqual([...cache.store.keys()], [`${version.id}/${name}`]);
  const before = reads.length;
  clearPptxCache(); // c22: a new instance — only the Storage cache knows this deck
  const again = await versionPptx(actor, version.id, cache.service, 'https://studio.example.invalid', 'pptx', { cacheKey: key });
  const keynote = await versionPptx(actor, version.id, cache.service, 'https://studio.example.invalid', 'keynote', { cacheKey: key });
  assert.equal(again.cached, true); assert.equal(keynote.cached, true); assert.equal(reads.length, before, 'no picture is read for a cached deck');
  assert.deepEqual(again.bytes, first.bytes); assert.deepEqual(keynote.bytes, first.bytes, 'Keynote is the same bytes'); assert.match(keynote.filename, /-keynote\.pptx$/u);
  assert.equal(again.slide_count, first.slide_count);
  // A file someone put in the version folder under any other name is never read: names need the server key.
  clearPptxCache(); cache.store.clear(); cache.store.set(`${version.id}/${PPTX_BUILDER}-${'A'.repeat(43)}`, new Uint8Array([0x50, 0x4b, 3, 4, 9]));
  assert.equal((await versionPptx(actor, version.id, cache.service, 'https://studio.example.invalid', 'pptx', { cacheKey: Buffer.alloc(32, 9) })).cached, false);
  assert.notEqual(exportCacheName(Buffer.alloc(32, 9), version.id, version.render_context.template, 'https://studio.example.invalid'), name, 'another key, another name');
  // c22: production, staging and the slides preview share Storage; a deck's video links carry the site, so each site has its own name.
  assert.notEqual(exportCacheName(key, version.id, version.render_context.template, 'https://other.example.invalid'), name, 'another site, another name');
  // No key, no cache calls at all.
  cache.log.length = 0; await versionPptx(actor, version.id, cache.service, 'https://studio.example.invalid', 'pptx', { cacheKey: null }); assert.deepEqual(cache.log, []);
  // Key sources: the own key wins; the replay key derives a different one; neither means off.
  assert.deepEqual(exportCacheKey({ EPS_EXPORT_CACHE_KEY_HEX: 'ab'.repeat(32) }), Buffer.from('ab'.repeat(32), 'hex'));
  const derived = exportCacheKey({ EPS_REVIEW_REPLAY_KEY: 'cd'.repeat(32) }); assert.ok(derived && derived.length === 32 && !derived.equals(Buffer.from('cd'.repeat(32), 'hex')));
  assert.equal(exportCacheKey({}), null); assert.equal(exportCacheKey({ EPS_EXPORT_CACHE_KEY_HEX: 'short' }), null);
});

test('c15 deck cache: a cache that is missing or failing only costs a rebuild', async () => {
  const { images, version, mimes } = ready();
  const broken = { ...service(version, images, mimes), readExportCache: async () => { throw new Error('bucket missing'); }, writeExportCache: async () => { throw new Error('policy missing'); } } as unknown as PresentationOperations;
  const deferred: (() => Promise<unknown>)[] = [];
  const built = await versionPptx(actor, version.id, broken, 'https://studio.example.invalid', 'pptx', { cacheKey: Buffer.alloc(32, 1), defer: task => { deferred.push(task); } });
  assert.equal(built.cached, false); assert.ok(built.bytes.byteLength > 10_000);
  assert.deepEqual(await Promise.all(deferred.map(task => task())), [false]);
});

test('c15 pictures: stored at most twice the size they are drawn; the crop and the layout use the original size', async () => {
  const { default: sharp } = await import('sharp');
  const { deckImage, drawnWidth, PPTX_IMAGE_SCALE } = await import('../../apps/web/lib/presentation-pptx.ts');
  assert.equal(PPTX_IMAGE_SCALE, 2);
  // Cover in a 300×400 box: drawn width = box width × natural width / cover width (the height limits the crop here).
  assert.equal(drawnWidth([3000, 2000], [{ box: [0, 0, 300, 400] }]), 300 * 3000 / Math.min(3000, 2000 * 300 / 400));
  assert.equal(drawnWidth([3000, 2000], [{ box: [0, 0, 300, 400], zoom: 2 }]), 2 * 300 * 3000 / 1500, 'zoom draws it larger');
  assert.equal(drawnWidth([3000, 2000], [{ box: [0, 0, 300, 400], fit: 'contain' }]), 300, 'contain fits inside the box');
  assert.equal(drawnWidth([3000, 2000], [{ box: [0, 0, 100, 100] }, { box: [0, 0, 600, 400] }]), 600 * 3000 / 3000, 'the largest use wins');
  const big = await sharp({ create: { width: 2400, height: 3200, channels: 3, background: '#7a5a40' } }).jpeg({ quality: 92 }).toBuffer();
  const small = await deckImage(new Uint8Array(big), 'image/jpeg', [2400, 3200], 300);
  const meta = await sharp(Buffer.from(small.bytes)).metadata();
  assert.equal(meta.width, 600); assert.equal(meta.height, 800); assert.equal(meta.format, 'jpeg'); assert.ok(small.bytes.byteLength < big.byteLength);
  // Already small enough, unreadable, or rotated by EXIF: the original is kept as it is.
  assert.equal((await deckImage(new Uint8Array(big), 'image/jpeg', [2400, 3200], 1300)).bytes.byteLength, big.byteLength);
  const junk = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]); assert.equal((await deckImage(junk, 'image/jpeg', [2400, 3200], 100)).bytes, junk);
  const rotated = await sharp({ create: { width: 2400, height: 3200, channels: 3, background: '#333' } }).jpeg().withMetadata({ orientation: 6 }).toBuffer();
  assert.equal((await deckImage(new Uint8Array(rotated), 'image/jpeg', [2400, 3200], 300)).bytes.byteLength, rotated.byteLength);
  const png = await sharp({ create: { width: 2000, height: 1000, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
  const logo = await deckImage(new Uint8Array(png), 'image/png', [2000, 1000], 200);
  assert.equal(logo.mimeType, 'image/png'); assert.equal((await sharp(Buffer.from(logo.bytes)).metadata()).hasAlpha, true);
});

test('c15 pictures: a framed portrait has the same source rectangle with a smaller stored picture', async () => {
  const { default: sharp } = await import('sharp');
  const { framedTemplate, referenceReview } = await import('../fixtures/reference-review.ts'); const { referenceSnapshot } = await import('../fixtures/reference-snapshot.ts');
  const review = referenceReview([{ name: 'Lead', slots: [[{ position: 'main', portrait: 'frame', name: 'Synthetic Lead' }]] }], { template: framedTemplate, logo: true });
  review.presentation!.slides[0].portrait = { ...review.presentation!.slides[0].portrait!, framing: 'manual', zoom: 1500, focal: [300, 200] };
  const { snapshot, images } = referenceSnapshot(review, 3); const version = { ...presentationVersionFixture(snapshot), status: 'ready' as const };
  const mimes = new Map(snapshot.asset_inventory.map(asset => [asset.asset_id, asset.mime_type]));
  // The same picture at 4× the pixels (same aspect): the stored copy shrinks, the crop rectangle is unchanged.
  const portrait = review.presentation!.slides[0].portrait!.asset_id; const original = images.get(portrait)!; const meta = await sharp(Buffer.from(original)).metadata();
  const large = new Map(images); large.set(portrait, new Uint8Array(await sharp(Buffer.from(original)).resize(meta.width! * 4, meta.height! * 4).jpeg({ quality: 95 }).toBuffer()));
  const rects = async (pictures: Map<string, Uint8Array>) => {
    const built = await versionPptx(actor, version.id, service(version, pictures, mimes), 'https://studio.example.invalid', 'pptx', { cacheKey: null });
    const files = unzipSync(built.bytes); const xml = Object.keys(files).filter(name => /^ppt\/slides\/slide\d+\.xml$/u.test(name)).map(name => strFromU8(files[name])).join('');
    const pic = /<p:pic>(?:(?!<\/p:pic>).)*descr="Synthetic Lead, presentation picture"(?:(?!<\/p:pic>).)*<\/p:pic>/su.exec(xml)?.[0] ?? '';
    const media = Object.entries(files).filter(([name]) => name.startsWith('ppt/media/')).reduce((sum, [, bytes]) => sum + bytes.byteLength, 0);
    return { rect: /<a:srcRect[^>]*\/>/u.exec(pic)?.[0], ext: /<a:ext [^>]*\/>/u.exec(pic)?.[0], media };
  };
  const [plain, scaled] = [await rects(images), await rects(large)];
  assert.ok(plain.rect, 'a cropped picture'); assert.equal(scaled.rect, plain.rect); assert.equal(scaled.ext, plain.ext);
  assert.ok(scaled.media < large.get(portrait)!.byteLength, 'the stored picture is smaller than the 4× original');
});
