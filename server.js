const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const multer = require('multer');
const path = require('path');
const session = require('express-session');
const bcrypt = require('bcrypt');
const fs = require('fs');
const { dbConnect } = require('./database');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// Ensure uploads dir
const uploadsDir = path.join(__dirname, 'public', 'uploads');
if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
}

// Ensure data dir
const dataDir = path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
}

// Multer for uploads
const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, uploadsDir),
    filename: (req, file, cb) => cb(null, Date.now() + path.extname(file.originalname))
});
const upload = multer({ storage });

// Middlewares
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));

const sessionMiddleware = session({
    secret: 'secret-chat-ai-key',
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 24 * 60 * 60 * 1000 } // 1 day
});
app.use(sessionMiddleware);

// Share session with socket.io
io.engine.use(sessionMiddleware);

let db;

// API Routes

app.post('/api/register', async (req, res) => {
    const { username, password } = req.body;
    if (!username || !password) return res.status(400).json({ error: 'Missing fields' });

    try {
        const hash = await bcrypt.hash(password, 10);
        const result = await db.run('INSERT INTO users (username, password) VALUES (?, ?)', [username, hash]);
        req.session.userId = result.lastID;
        req.session.username = username;
        req.session.isAdmin = 0;
        res.json({ success: true, message: 'Registrado' });
    } catch (e) {
        res.status(400).json({ error: 'Username taken' });
    }
});

app.post('/api/login', async (req, res) => {
    const { username, password } = req.body;
    const user = await db.get('SELECT * FROM users WHERE username = ?', [username]);
    if (!user) return res.status(400).json({ error: 'Invalid user' });

    const match = await bcrypt.compare(password, user.password);
    if (!match) return res.status(400).json({ error: 'Invalid password' });

    req.session.userId = user.id;
    req.session.username = user.username;
    req.session.isAdmin = user.is_admin;
    res.json({ success: true, isAdmin: user.is_admin });
});

app.post('/api/logout', (req, res) => {
    req.session.destroy();
    res.json({ success: true });
});

app.get('/api/me', async (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: 'Not logged in' });
    res.json({ id: req.session.userId, username: req.session.username, isAdmin: req.session.isAdmin });
});

// Admin Routes
const isAdmin = (req, res, next) => {
    if (req.session.isAdmin) return next();
    res.status(403).json({ error: 'Forbidden' });
};

app.get('/api/admin/users', isAdmin, async (req, res) => {
    const users = await db.all('SELECT id, username, is_admin, created_at FROM users');
    res.json(users);
});

app.delete('/api/admin/users/:id', isAdmin, async (req, res) => {
    await db.run('DELETE FROM users WHERE id = ?', [req.params.id]);
    res.json({ success: true });
});

app.get('/api/admin/messages', isAdmin, async (req, res) => {
    const messages = await db.all('SELECT * FROM messages ORDER BY id DESC LIMIT 50');
    res.json(messages);
});

app.delete('/api/admin/messages/:id', isAdmin, async (req, res) => {
    await db.run('DELETE FROM messages WHERE id = ?', [req.params.id]);
    res.json({ success: true });
});

// Upload endpoint
app.post('/api/upload', upload.single('photo'), async (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!req.file) return res.status(400).json({ error: 'No file' });

    const url = '/uploads/' + req.file.filename;

    // Save to DB
    const result = await db.run(
        'INSERT INTO messages (user_id, username, content, type, media_url) VALUES (?, ?, ?, ?, ?)',
        [req.session.userId, req.session.username, '', 'image', url]
    );

    const msg = await db.get('SELECT * FROM messages WHERE id = ?', [result.lastID]);
    io.emit('chat message', msg);

    res.json({ success: true, url });
});

// Socket.io
io.on('connection', async (socket) => {
    const session = socket.request.session;
    
    // Send previous messages on connect
    const history = await db.all('SELECT * FROM messages ORDER BY id ASC LIMIT 100');
    socket.emit('history', history);

    if (session && session.userId) {
        socket.on('chat message', async (msgStr) => {
            const data = JSON.parse(msgStr);
            const { content, type, media_url } = data;
            
            const result = await db.run(
                'INSERT INTO messages (user_id, username, content, type, media_url) VALUES (?, ?, ?, ?, ?)',
                [session.userId, session.username, content || '', type || 'text', media_url || null]
            );

            const inserted = await db.get('SELECT * FROM messages WHERE id = ?', [result.lastID]);
            io.emit('chat message', inserted);
        });
    }
});

// Boot
const PORT = process.env.PORT || 3000;
dbConnect().then(d => {
    db = d;
    server.listen(PORT, () => {
        console.log(`Server running on http://localhost:${PORT}`);
    });
});
