// docs/http-files.md: .http files and Endpoints Explorer on a copy of src/__fixtures__/endpoints (TodoApi: minimal APIs and a controller).
// - requests.http with a file variable, an environment variable from http-client.env.json, {{$randomInt}} and a request variable: the
//   language is HTTP, a "Send request" lens per request, the status bar shows the first environment (dev)
// - Send request on the GET: a local test server gets it with the resolved URL and headers; the response tab beside shows status, headers
//   and the indented JSON body; Send request on the POST: its body and the token from the GET's response (request variable) arrive
// - Select Environment (the status bar) to "other": the next request carries the other environment's value
// - a variable defined nowhere is underlined as a warning
// - Endpoints Explorer lists TodoApi's endpoints (minimal APIs with their group prefixes, the controller's routes); Generate Request on
//   POST /todos/ creates TodoApi.http with @TodoApi_HostAddress from launchSettings.json and the request, and opens it
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareFixture, launch, check, part, startServer, quickInput, pickQuick, pickMenu, screenshotFailure } from './lib.mjs';

const received = [];
const server = await startServer((req, res) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
        received.push({ method: req.method, url: req.url, headers: req.headers, body });
        res.writeHead(200, { 'Content-Type': 'application/json', 'X-Served-By': 'test-server' });
        res.end(JSON.stringify({ token: 'tok-123', method: req.method, url: req.url }));
    });
});

const http = [
    '@path=echo',
    '# @name first',
    'GET {{HostAddress}}/{{path}}?n={{$randomInt 7 8}}',
    'Accept: application/json',
    'X-Env: {{Tag}}',
    '',
    '###',
    '',
    'POST {{HostAddress}}/todos',
    'Content-Type: application/json',
    'X-Token: {{first.response.body.$.token}}',
    '',
    '{"title": "{{path}}"}',
    '',
    '###',
    '',
    'GET {{HostAddress}}/{{undefinedThing}}',
    '',
].join('\n');
const env = JSON.stringify({ dev: { HostAddress: server.url, Tag: 'dev-tag' }, other: { HostAddress: server.url, Tag: 'other-tag' } }, null, 2);
const ws = prepareFixture('endpoints', {}, { 'TodoApi/requests.http': http, 'TodoApi/http-client.env.json': env });
const { app, win } = await launch(ws);
const until = async (f, seconds = 20) => { for (let i = 0; i < seconds * 2; i++) { if (await f()) return true; await win.waitForTimeout(500); } return false; };
const editorText = () => win.locator('.editor-group-container .monaco-editor .view-lines').evaluateAll(all => all.map(lines => lines.innerText.replace(/ /g, ' ')).join('\n---\n'));
const lenses = () => win.locator('.editor-group-container.active .codelens-decoration a', { hasText: 'Send request' });

async function openFile(name) {
    await win.locator('.part.editor').click({ timeout: 5000 }).catch(() => {});
    await win.keyboard.press('Control+p');
    if (!await quickInput(win)) throw new Error('Quick Open did not open');
    await win.keyboard.type(name);
    await pickQuick(win, new RegExp(`^${name.replace('.', '\\.')}\\b`));
    await win.locator('.tab.active', { hasText: name }).waitFor({ timeout: 15000 });
}

try {
    await part('the .http file: language, lenses, environment', async () => {
        await openFile('requests.http');
        const language = win.locator('#status\\.editor\\.mode');
        check('the status bar\'s language is HTTP', await until(async () => (await language.innerText().catch(() => '')).trim() === 'HTTP'), await language.innerText().catch(() => ''));
        check('a "Send request" lens above each of the three requests', await until(async () => await lenses().count() === 3), String(await lenses().count()));
        // The grammar (syntaxes/http.grammar.json): the method, a variable and the separator are not plain text
        const spans = () => win.locator('.editor-group-container.active .monaco-editor .view-lines .view-line > span > span')
            .evaluateAll(all => all.map(span => ({ text: span.textContent.trim(), plain: /\bmtk1\b/.test(span.className) })));
        for (const word of ['GET', 'HostAddress', '###']) {
            check(`"${word}" is highlighted`, await until(async () => (await spans()).some(span => span.text === word && !span.plain)), JSON.stringify((await spans()).filter(span => span.text === word)));
        }
        const status = win.locator('.statusbar-item', { hasText: 'dev' });
        check('the status bar shows the first environment, dev', await until(async () => await status.count() > 0));
    });

    await part('Send request: GET with variables', async () => {
        await lenses().nth(0).click();
        check('the server got GET /echo?n=7', await until(() => received.some(r => r.method === 'GET' && r.url === '/echo?n=7')), JSON.stringify(received));
        const get = received.find(r => r.url === '/echo?n=7');
        check('with the environment\'s header value', get?.headers['x-env'] === 'dev-tag', JSON.stringify(get?.headers));
        check('the response tab beside shows status, a header and the indented body', await until(async () => {
            const text = await editorText();
            return text.includes('HTTP/1.1 200 OK') && text.includes('X-Served-By: test-server') && text.includes('"token": "tok-123"');
        }), await editorText());
        check('the response tab is named after the .http file', await win.locator('.tab', { hasText: 'Response requests.http' }).count() > 0);
    });

    await part('Send request: POST with a body and a request variable', async () => {
        // the .http editor again (the response opened beside it and kept the focus where it was)
        await win.locator('.tab', { hasText: 'requests.http' }).filter({ hasNotText: 'Response' }).first().click();
        await until(async () => await lenses().count() === 3);
        await lenses().nth(1).click();
        check('the server got POST /todos with the body', await until(() => received.some(r => r.method === 'POST' && r.url === '/todos')), JSON.stringify(received));
        const post = received.find(r => r.method === 'POST');
        check('the body has the file variable', post?.body === '{"title": "echo"}', post?.body);
        check('X-Token is the token from the GET\'s response', post?.headers['x-token'] === 'tok-123', JSON.stringify(post?.headers));
        check('the response tab shows the POST', await until(async () => (await editorText()).includes('# POST ')), await editorText());
    });

    await part('another environment', async () => {
        await win.locator('.tab', { hasText: 'requests.http' }).filter({ hasNotText: 'Response' }).first().click();
        await win.locator('.statusbar-item', { hasText: 'dev' }).first().click();
        await pickQuick(win, /^other\b/);
        check('the status bar shows other', await until(async () => await win.locator('.statusbar-item', { hasText: 'other' }).count() > 0));
        received.length = 0;
        // The quick pick gives the focus back to the response beside (where the POST's response went), and lenses() looks in the
        // active group: without this the lens click waited in the response's group (failed in every full run, also before the code split)
        await win.locator('.tab', { hasText: 'requests.http' }).filter({ hasNotText: 'Response' }).first().click();
        await until(async () => await lenses().count() === 3);
        await lenses().nth(0).click();
        check('the request carries the other environment\'s value', await until(() => received.some(r => r.headers['x-env'] === 'other-tag')), JSON.stringify(received.map(r => r.headers['x-env'])));
    });

    await part('an undefined variable is a warning', async () => {
        await win.keyboard.press('Control+Shift+m');
        const problems = win.locator('.markers-panel');
        check('the Problems panel names undefinedThing', await until(async () => (await problems.innerText().catch(() => '')).includes('undefinedThing')), await problems.innerText().catch(() => ''));
    });

    await part('Endpoints Explorer: the list and Generate Request', async () => {
        const tab = win.locator('.activitybar [role=tab]:has(a[aria-label="Solution Explorer"])');
        if (await tab.getAttribute('aria-expanded') !== 'true') await tab.click();
        const header = win.locator('.pane-header', { hasText: 'Endpoints Explorer' }).first();
        await header.waitFor({ timeout: 30000 });
        if (await header.getAttribute('aria-expanded') !== 'true') await header.click();
        // The list renders the rows it has room for: the Solution Explorer collapsed and the panel closed give it the side bar's height
        const solutionHeader = win.locator('.pane-header', { hasText: /^\s*Solution Explorer/i }).first();
        if (await solutionHeader.getAttribute('aria-expanded') === 'true') await solutionHeader.click();
        await win.keyboard.press('Control+j');
        const pane = win.locator('.pane', { has: header });
        const rows = () => pane.locator('.monaco-list-row').evaluateAll(all => all.map(row =>
            [row.querySelector('.label-name'), row.querySelector('.label-description')].map(part => part?.textContent.trim()).filter(Boolean).join(' ')));
        const expected = ['TodoApi', '/ GET', '/todos/ GET', '/todos/{id:int} GET', '/todos/ POST', '/todos/{id:int} DELETE', '/api/settings/{name} PUT',
            '/api/WeatherForecast GET', '/api/WeatherForecast/{city} GET', '/api/WeatherForecast POST', '/health GET', '/api/WeatherForecast/Ping GET'];
        check('the endpoints of TodoApi', await until(async () => { const found = await rows(); return expected.every(row => found.includes(row)); }, 30), JSON.stringify(await rows()));
        const row = pane.locator('.monaco-list-row', { hasText: 'POST' }).filter({ hasText: '/todos/' }).first();
        await row.click({ button: 'right' });
        await pickMenu(win, ['Generate Request']);
        const file = join(ws.folder, 'TodoApi/TodoApi.http');
        check('TodoApi.http is created', await until(() => existsSync(file)));
        const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
        check('it starts with the host variable from launchSettings.json', text.startsWith('@TodoApi_HostAddress = http://localhost:5094\n'), text);
        check('and has the request with a JSON body', text.includes('POST {{TodoApi_HostAddress}}/todos/\nContent-Type: application/json\nAccept: application/json\n\n{\n  //Todo\n}\n\n###'), text);
        check('TodoApi.http is open', await until(async () => await win.locator('.tab.active', { hasText: 'TodoApi.http' }).count() > 0));
    });
} catch (error) {
    await screenshotFailure(win);
    throw error;
} finally {
    await app.close();
    server.close();
}
