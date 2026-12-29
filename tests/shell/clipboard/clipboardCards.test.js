import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import St from 'gi://St';

import {
  copyImage,
  createImage,
  getCard,
  getClipboardManager,
  openPanel,
  runClipboardScenarios,
  waitForEntry,
} from '../support/clipboard.js';
import {
  ensureOverviewHidden,
  expect,
  EXTENSION_UUID,
  waitForExtension,
  waitForLayout,
} from '../support/testUtils.js';

const WORDS = 'These words take some of the space that a card has. ';
const CODE = 'const value = compute(); // note';
const HEBREW = 'מילים מימין לשמאל ';

function findAll(actor, styleClass) {
  const matches = actor instanceof St.Widget && actor.has_style_class_name(styleClass);
  const inside = actor.get_children().flatMap((child) => findAll(child, styleClass));
  return matches ? [actor, ...inside] : inside;
}

function getLabels(actor) {
  if (actor instanceof St.Label) return [actor.text];
  return actor.get_children().flatMap(getLabels);
}

/** The space around an actor inside the content of a card, which is what its border surrounds. */
function getGaps(card, actor) {
  const content = card.get_theme_node().get_content_box(card.get_allocation_box());
  const { origin } = card.get_transformed_extents();
  const { origin: position, size } = actor.get_transformed_extents();
  const left = position.x - origin.x - content.x1;
  const top = position.y - origin.y - content.y1;
  return {
    left,
    top,
    right: content.get_width() - left - size.width,
    bottom: content.get_height() - top - size.height,
  };
}

async function openCards(...texts) {
  await openPanel(...texts);
  return texts.map(getCard);
}

async function textsGrowUntilTheyAreCut() {
  const cards = await openCards('short', WORDS.repeat(2), WORDS.repeat(10));
  const [short, medium, long] = cards.map((card) => card.height);
  expect(short < medium && medium < long, `The heights are ${short}, ${medium} and ${long}`);
  expect(long <= 100, `A long text makes a card of ${long} px`);

  for (const card of cards) {
    const [label] = findAll(card, 'aurora-clipboard-item-label');
    const layout = label.clutter_text.get_layout();
    const cut = card === cards[2];
    expect(layout.is_ellipsized() === cut, `"${label.text}" is ${cut ? 'not ' : ''}cut`);
    const [, height] = layout.get_pixel_size();
    expect(height <= label.height, `${height} px of text are in a label of ${label.height} px`);
  }
}

async function textsAreShownInOneParagraph() {
  const [lines, huge] = await openCards('  two\n\n\tlines\n', WORDS.repeat(1000));
  const [text] = getLabels(lines);
  expect(text === 'two lines', `The text is shown as "${text}"`);
  const [start] = getLabels(huge);
  expect(start.length <= 1000, `${start.length} characters of a text are laid out`);
}

async function buttonsFloatOverTheContent() {
  copyImage(createImage(0x3366ccff));
  await waitForEntry('Image');
  const texts = [
    'short',
    WORDS.repeat(10),
    HEBREW,
    HEBREW.repeat(10),
    `${CODE}\n${CODE}`,
    'https://example.com/',
  ];
  const cards = await openCards(...texts);
  cards.push(getCard('Image'));
  const { _list: list } = getClipboardManager().panel;
  const select = (card) => {
    list.select(card);
    return waitForLayout();
  };

  for (const card of cards) {
    const { text, kind } = card.entry;
    await select(cards.find((other) => other !== card));
    const { height } = card;
    await select(card);
    expect(card.height === height, `The height of "${text}" goes from ${height} to ${card.height}`);

    // They cover the end of the text, which is on the left in some languages.
    const inset = kind === 'image' ? 6 : 0;
    const { left, right, top } = getGaps(card, card._buttons);
    const side = text.startsWith(HEBREW.trim()) ? left : right;
    expect(
      side === inset && top === inset,
      `The buttons of "${text}" are ${side},${top} px from its corner`,
    );
    const [, , ...needed] = card._buttons.get_preferred_size();
    const used = card._buttons.get_size().map((length) => length + 2 * inset);
    expect(used.join() === needed.join(), `The buttons need ${needed} px and use ${used}`);
    if (kind === 'text') {
      const gaps = getGaps(card, card.child.first_child);
      expect(gaps.left === 0 && gaps.right === 0, `"${text}" is not as wide as its card`);
    }
  }
}

async function textsStartAwayFromTheButtons() {
  const cards = await openCards('short', HEBREW);
  await waitForLayout();
  const [english, hebrew] = cards.map((card) => {
    const { clutter_text: label } = findAll(card, 'aurora-clipboard-item-label')[0];
    const { x, width } = label.get_layout().get_pixel_extents()[1];
    return [x, label.width - x - width];
  });
  expect(english[0] === 0 && english[1] > 0, `"short" has ${english} px around it`);
  expect(hebrew[1] === 0 && hebrew[0] > 0, `Hebrew has ${hebrew} px around it`);
}

async function codeShowsItsFirstLines() {
  const lines = (count) => Array.from({ length: count }, () => CODE).join('\n');
  const minified = [CODE, 'x'.repeat(10_000), CODE].join('\n');
  const [five, six, cut] = await openCards(lines(5), lines(6), minified);
  expect(five.height === six.height, `The heights are ${five.height} and ${six.height}`);
  for (const card of [five, six]) {
    const [numbers, code] = getLabels(card);
    expect(numbers === '1\n2\n3\n4\n5', `The numbers of the lines are ${numbers}`);
    expect(code === lines(5), `The code is ${code}`);
  }

  const badgeOf = (card) => findAll(card, 'aurora-clipboard-item-code-badge')[0];
  expect(!badgeOf(five), 'Code that is shown in full has a badge');
  expect(badgeOf(six).text === '6 lines', `The badge says "${badgeOf(six).text}"`);
  const { right, top, bottom } = getGaps(six, badgeOf(six));
  expect(
    right === 1 && bottom === 1 && top > bottom,
    `The badge is ${right} px from the right, ${bottom} from the bottom and ${top} from the top`,
  );

  const [, code] = getLabels(cut);
  expect(code.length < 2000, `${code.length} characters of a line are laid out`);
  const [label] = findAll(five, 'aurora-clipboard-item-code-label');
  expect(label.clutter_text.use_markup, 'The code has no colors');
}

async function linksShowTheirPreviews() {
  const { store } = getClipboardManager();
  const texts = ['https://example.com/', 'https://example.net/path?query', 'https://example.org/'];
  await openPanel(...texts);
  const [, title, thumbnail] = await Promise.all(texts.map(waitForEntry));
  store.setPreview(title, { title: 'Title', description: '' });
  store.setPreview(thumbnail, {
    title: 'Title',
    description: 'Description',
    thumbnail: new GLib.Bytes(new Uint8Array(96 * 96 * 4).fill(255)),
  });

  const labels = texts.map((text) => getLabels(getCard(text)).join());
  const expected = [
    'example.com,example.com',
    'Title,example.net/path',
    'Title,Description,example.org',
  ];
  expect(labels.join(' | ') === expected.join(' | '), `The links say ${labels.join(' | ')}`);

  const [first, second, image, extra] = texts.flatMap((text) =>
    findAll(getCard(text), 'aurora-clipboard-item-link-thumb'),
  );
  expect(first && !second && !image && !extra, 'Only the last link has a thumbnail');
  expect(first.get_content() instanceof St.ImageContent, 'The thumbnail has no image');
  await waitForLayout();
  const { width, height } = first;
  expect(width === 56 && height === 56, `The thumbnail has ${width}x${height} px`);
}

async function buttonsLeaveTheStartOfATitle() {
  const { store } = getClipboardManager();
  const text = 'https://example.com/';
  const panel = await openPanel(text);
  store.setPreview(await waitForEntry(text), { title: HEBREW, description: '' });
  const card = getCard(text);
  panel._list.select(card);
  await waitForLayout();
  const { left } = getGaps(card, card._buttons);
  expect(left === 0, `The buttons are ${left} px away from the end of a title in Hebrew`);
}

async function imagesFillTheirCards() {
  copyImage(createImage(0x3366ccff));
  const { filePath } = await waitForEntry('Image');
  const thumbnail = Gio.File.new_for_path(filePath.replace('.png', '.thumb.png'));
  const isMissing = (card) => findAll(card, 'aurora-clipboard-image-missing').length > 0;

  const panel = await openPanel();
  expect(getCard('Image').accessible_name === 'Image', 'The image has no name');
  const { style } = getCard('Image');
  expect(style.includes(thumbnail.get_uri()), `The style of an image is "${style}"`);
  expect(!isMissing(getCard('Image')), 'An image is shown as missing');

  thumbnail.delete(null);
  panel._store.emit('changed');
  expect(!getCard('Image').style, 'The style of an image has a file that does not exist');
  expect(isMissing(getCard('Image')), 'A missing image is not shown as such');
}

/** A screen reader has nothing else to say about them. */
async function cardsAndButtonsHaveNames() {
  const link = 'https://example.com/';
  await openPanel('  text\n', WORDS.repeat(10), link);
  const { store } = getClipboardManager();
  store.setPreview(await waitForEntry(link), { title: 'Title', description: '' });
  store.togglePin(await waitForEntry(link));

  const names = ['  text\n', WORDS.repeat(10), link].map((text) => getCard(text).accessible_name);
  expect(names[0] === 'text' && names[2] === 'Title', `The cards are called ${names}`);
  expect(WORDS.repeat(5).startsWith(names[1]), `The name of a long text is "${names[1]}"`);
  for (const [text, expected] of [
    ['  text\n', 'Pin,Delete,More Options'],
    [link, 'Unpin,Delete,More Options'],
  ]) {
    const buttons = getCard(text)
      ._buttons.get_children()
      .map((button) => button.accessible_name);
    expect(buttons.join() === expected, `The buttons are called ${buttons}`);
  }
}

async function pinnedCardsKeepTheirPin() {
  const { store } = getClipboardManager();
  await openPanel('pinned', 'text');
  store.togglePin(await waitForEntry('pinned'));
  getClipboardManager().panel._list.select(getCard('text'));

  const { _buttons: buttons, _pinButton: pin } = getCard('pinned');
  expect(buttons.visible && pin.visible && pin.checked, 'The pin is not shown');
  expect(!pin.reactive, 'A click on the pin would remove it instead of choosing the card');
  expect(!getCard('text')._pinButton.checked, 'A card that is not pinned has a pin');
  const theme = buttons.get_theme_node();
  const padding = theme.get_horizontal_padding() + theme.get_vertical_padding();
  expect(
    theme.get_background_color().alpha === 0 && padding === 0,
    'There is a box around the pin',
  );
}

async function emptyHistoryExplainsItself() {
  const panel = await openPanel();
  const [empty] = getLabels(panel._list);
  expect(empty === 'Clipboard history is empty', `An empty history says "${empty}"`);
  panel._searchEntry.text = 'x';
  const [noResults] = getLabels(panel._list);
  expect(noResults === 'No Results', `A search without results says "${noResults}"`);
}

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  await ensureOverviewHidden();
  await runClipboardScenarios([
    textsGrowUntilTheyAreCut,
    textsAreShownInOneParagraph,
    buttonsFloatOverTheContent,
    textsStartAwayFromTheButtons,
    codeShowsItsFirstLines,
    linksShowTheirPreviews,
    buttonsLeaveTheStartOfATitle,
    imagesFillTheirCards,
    cardsAndButtonsHaveNames,
    pinnedCardsKeepTheirPin,
    emptyHistoryExplainsItself,
  ]);
}
