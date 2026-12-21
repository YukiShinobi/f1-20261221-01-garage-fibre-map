'use strict';
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {pathToFileURL} = require('node:url');
const {resolve} = require('node:path');
const {readFile} = require('node:fs/promises');
const example = require('./example');

async function run() {
  const browser = await chromium.launch({executablePath: process.env.CHROME_PATH});
  try {
    const page = await browser.newPage({offline:true});
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', r => { if (/^https?:/.test(r.url())) errors.push(r.url()); });
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(pathToFileURL(resolve(__dirname, 'index.html')).href);
    const text = id => page.locator('#' + id).innerText();
    assert.match(await text('recommend'), /7 to 4/);
    await page.getByTitle('Toggle loss of F01').click();
    assert.match(await text('status'), /factory, garage/);
    assert.equal(await page.locator('.node.off').count(), 4);
    assert.equal(await page.locator('#ranking tr').last().locator('td').nth(3).innerText(), '7');
    await page.selectOption('#round', 'arrival');
    assert.match(await text('spans'), /-0.250/);
    assert.match(await text('ready'), /F03 \+ F04/);
    assert.equal(await text('ranking'), '');
    await page.selectOption('#round', 'repatch');
    const download = page.waitForEvent('download');
    await page.click('#save');
    const report = JSON.parse(await readFile(await (await download).path(), 'utf8'));
    assert.equal(report.outage, 'lead/F01');
    assert.equal(report.simulation[0].missed, 4);
    assert.ok(report.delta.every(row => row.status === 'restored'));
    const load = data => page.setInputFiles('#file', {
      name: 'scan.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data))
    });
    await load({...example, capture_scan:'yesterday'});
    await page.locator('#error').waitFor({state:'visible'});
    assert.ok(await page.isDisabled('#save'));
    assert.ok(await page.isHidden('#content'));
    await load({plan:example.plan, scans:[example.scans[0]]});
    await page.locator('#content').waitFor({state:'visible'});
    assert.match(await text('recommend'), /Physical review only/);
    await page.click('#reset');
    await page.setViewportSize({width:360,height:780});
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    await page.selectOption('#cut', 'tray/north');
    assert.match(await text('status'), /factory, garage/);
    assert.deepEqual(errors, []);
    console.log('Offline diagram, scan binding, outage, export, bad import, reset and narrow viewport passed');
  } finally {
    await browser.close();
  }
}
run().catch(e => {console.error(e); process.exitCode = 1;});
