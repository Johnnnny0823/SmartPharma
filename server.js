const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const app = express();
const port = 3000;

const localHosts = new Set(['localhost:' + port, '127.0.0.1:' + port]);
app.disable('x-powered-by');
app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('X-Frame-Options', 'DENY');
    const host = req.get('host');
    if (!localHosts.has(host)) return res.sendStatus(403);
    const origin = req.get('origin');
    const isRead = req.method === 'GET' || req.method === 'HEAD';
    if ((!isRead || origin) && origin !== 'http://' + host) return res.sendStatus(403);
    next();
});
app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
});
app.use(express.json({ limit: '10mb' }));
for (const [route, file] of Object.entries({
    '/': 'index.html',
    '/index.html': 'index.html',
    '/script.js': 'script.js',
    '/style_final.css': 'style_final.css',
})) {
    app.get(route, (req, res) => res.sendFile(file, { root: __dirname }));
}

const db = new sqlite3.Database(path.join(__dirname, 'database.sqlite'), sqlite3.OPEN_READWRITE, (err) => {
    if (err) console.error(err.message);
    else console.log('Connected to the SQLite database.');
});

// Keep reset and write batches from overlapping. Reads use a separate connection.
let pendingWrite = Promise.resolve();
function queueWrite(operation) {
    const result = pendingWrite.then(operation);
    pendingWrite = result.catch(() => {});
    return result;
}

async function writeBatch(operation) {
    await queueWrite(async () => {
        const connection = await new Promise((resolve, reject) => {
            const writer = new sqlite3.Database(path.join(__dirname, 'database.sqlite'), sqlite3.OPEN_READWRITE,
                error => error ? reject(error) : resolve(writer));
        });
        const run = promisify(connection.run.bind(connection));
        try {
            await run('BEGIN IMMEDIATE');
            try {
                await operation(run);
                await run('COMMIT');
            } catch (error) {
                await run('ROLLBACK');
                throw error;
            }
        } finally {
            await promisify(connection.close.bind(connection))();
        }
    });
}

// GET /api/inventory
app.get('/api/inventory', (req, res) => {
    try {
        db.all(`SELECT * FROM inventory`, [], (err, rows) => {
            if (err) return res.status(500).json({ error: 'Request failed' });
            const data = rows.map(r => ({...r, rxOnly: r.rxOnly === 1}));
            res.json(data);
        });
    } catch (e) {
        res.status(500).json({ error: 'Request failed' });
    }
});

// GET /api/requests
app.get('/api/requests', (req, res) => {
    try {
        db.all(`SELECT * FROM requests`, [], (err, rows) => {
            if (err) return res.status(500).json({ error: 'Request failed' });
            const data = rows.map(r => {
                const out = {...r, from: r.from_station, to: r.to_station};
                delete out.from_station;
                delete out.to_station;
                return out;
            });
            res.json(data);
        });
    } catch (e) {
        res.status(500).json({ error: 'Request failed' });
    }
});

app.post('/api/syncInventory', async (req, res) => {
    const inventory = req.body;
    if (!Array.isArray(inventory) || inventory.some(item => !item || Array.isArray(item) || typeof item !== 'object')) {
        return res.status(400).json({ error: 'Expected an array of objects' });
    }
    await writeBatch(async run => {
        for (const item of inventory) {
            await run(`INSERT OR REPLACE INTO inventory (drugCode, drugChineseName, drugEnglishName, price, rxOnly, atcCode, dosageForm, singleCompoundFlag, manufacturer, temperatureReq, stock_DEYI, stock_FUXING_HC, stock_KAO_CLINIC, stock_SHISHENG_FX, stock_GREAT_TREE, stock_SHISHENG_KZ, stock_ZISHENG) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [item.drugCode, item.drugChineseName, item.drugEnglishName, item.price || 0, item.rxOnly ? 1 : 0, item.atcCode, item.dosageForm, item.singleCompoundFlag, item.manufacturer, item.temperatureReq,
                    item.stock_DEYI || 0, item.stock_FUXING_HC || 0, item.stock_KAO_CLINIC || 0, item.stock_SHISHENG_FX || 0, item.stock_GREAT_TREE || 0, item.stock_SHISHENG_KZ || 0, item.stock_ZISHENG || 0]);
        }
    });
    res.json({ status: 'success' });
});

app.post('/api/syncRequests', async (req, res) => {
    const requests = req.body;
    if (!Array.isArray(requests) || requests.some(item => !item || Array.isArray(item) || typeof item !== 'object')) {
        return res.status(400).json({ error: 'Expected an array of objects' });
    }
    await writeBatch(async run => {
        await run('DELETE FROM requests');
        for (const reqItem of requests) {
            await run(`INSERT INTO requests (id, date, from_station, to_station, item, drugCode, qty, status, targetTime, relatedReserveId, dispatchTime, logisticsCondition, payment, pickupTime, paidStatus, price, prescriptionImg, prescriptionStatus) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [reqItem.id, reqItem.time || reqItem.date, reqItem.from, reqItem.to, reqItem.item, reqItem.drugCode || null, reqItem.qty, reqItem.status,
                    reqItem.targetTime || null, reqItem.relatedReserveId || null, reqItem.dispatchTime || null, reqItem.logisticsCondition || null, reqItem.payment || null, reqItem.pickupTime || null,
                    reqItem.paidStatus || null, reqItem.price || 0, reqItem.prescriptionImg || null, reqItem.prescriptionStatus || null]);
        }
    });
    res.json({ status: 'success' });
});

// GET /api/disease-seasonal?county=桃園市&years=5
// 讀取 fetch_cdc_data.py 寫入的 disease_monthly，算出各疾病每月平均就診人次與占全年比例
app.get('/api/disease-seasonal', (req, res) => {
    if (req.query.county !== undefined && typeof req.query.county !== 'string') {
        return res.status(400).json({ error: 'Invalid county' });
    }
    const county = (req.query.county || '').trim();
    const yearsWanted = Math.min(Math.max(parseInt(req.query.years, 10) || 5, 1), 20);
    const thisYear = new Date().getFullYear();
    const all = (sql, params) => new Promise((resolve, reject) =>
        db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows))));

    (async () => {
        // 只取已經結束的完整年度，避免今年資料不完整拉低平均
        let yearRows = await all(
            'SELECT DISTINCT year FROM disease_monthly WHERE year < ? ORDER BY year DESC LIMIT ?',
            [thisYear, yearsWanted]);
        if (yearRows.length === 0) {
            yearRows = await all('SELECT DISTINCT year FROM disease_monthly ORDER BY year DESC LIMIT ?', [yearsWanted]);
        }
        if (yearRows.length === 0) return res.json({ available: false, reason: 'empty' });

        const years = yearRows.map(r => r.year).sort((a, b) => a - b);
        const yearFrom = years[0];
        const yearTo = years[years.length - 1];

        const countyFilter = county ? 'AND county = ?' : '';
        const params = county ? [yearFrom, yearTo, county] : [yearFrom, yearTo];
        const rows = await all(
            `SELECT disease_code, disease_name, drug_hint, month, SUM(cases) AS cases
               FROM disease_monthly
              WHERE year BETWEEN ? AND ? ${countyFilter}
              GROUP BY disease_code, disease_name, drug_hint, month`, params);
        const counties = await all(
            `SELECT county, SUM(cases) AS cases FROM disease_monthly
              WHERE year BETWEEN ? AND ? GROUP BY county ORDER BY cases DESC`, [yearFrom, yearTo]);
        const log = await all('SELECT disease_code, fetched_at FROM cdc_fetch_log', []).catch(() => []);

        const order = ['flu', 'ev', 'diarrhea'];
        const byCode = {};
        for (const r of rows) {
            const d = byCode[r.disease_code] || (byCode[r.disease_code] = {
                code: r.disease_code, name: r.disease_name, drug: r.drug_hint, totals: Array(12).fill(0)
            });
            d.totals[r.month - 1] += r.cases;
        }
        const rank = code => (order.includes(code) ? order.indexOf(code) : 99);
        const diseases = Object.values(byCode)
            .sort((a, b) => rank(a.code) - rank(b.code))
            .map(d => {
                const sum = d.totals.reduce((a, b) => a + b, 0);
                return {
                    code: d.code, name: d.name, drug: d.drug, totalCases: sum,
                    monthlyAvg: d.totals.map(v => Math.round((v / years.length) * 10) / 10),
                    share: d.totals.map(v => (sum ? Math.round((v / sum) * 1000) / 10 : 0)),
                    peakMonth: sum ? d.totals.indexOf(Math.max(...d.totals)) + 1 : null
                };
            });

        res.json({
            available: true,
            county: county || '全國',
            yearFrom, yearTo, yearCount: years.length,
            counties: counties.map(c => c.county),
            fetchedAt: log.map(l => l.fetched_at).sort().pop() || null,
            diseases
        });
    })().catch(err => {
        if (/no such table/.test(err.message)) {
            return res.json({ available: false, reason: 'not_fetched' });
        }
        res.status(500).json({ error: 'Request failed' });
    });
});

app.post('/api/reset', async (req, res) => {
    await queueWrite(() => promisify(execFile)(
        process.execPath, [path.join(__dirname, 'init_db.js')], { cwd: __dirname, timeout: 15000 },
    ));
    res.json({ status: 'success', message: 'Database reset successfully' });
});

app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.status === 413) return res.status(413).json({ error: 'Request too large' });
    if (error.status === 400) return res.status(400).json({ error: 'Invalid JSON' });
    console.error('Request failed:', error.code || error.name);
    return res.status(500).json({ error: 'Request failed' });
});

app.listen(port, '127.0.0.1', () => {
    console.log(`Demo listening at http://127.0.0.1:${port}`);
});
