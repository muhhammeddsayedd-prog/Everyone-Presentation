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

test('PowerPoint is refused for unfinished versions and for retained 1.0/1.1 templates', async () => {
  const { images, version, mimes } = ready();
  await assert.rejects(versionPptx(actor, version.id, service({ ...version, status: 'rendering' }, images, mimes), 'https://studio.example.invalid'), { code: 'PRESENTATION_NOT_READY' });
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
    const pending = await invokeMcpTool('download_version_pptx', { version_id: version.id }, mcpActor, { ...services, presentation: service({ ...version, status: 'rendering' }, images, mimes) });
    assert.equal((pending.structuredContent as { error: { code: string } }).error.code, 'PRESENTATION_NOT_READY');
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
