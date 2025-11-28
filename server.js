const express = require('express');
const path = require('path');
const { nanoid } = require('nanoid');
const fs = require('fs');
const { Low } = require('lowdb');
const { JSONFile } = require('lowdb/node');
const multer = require('multer');
const { body, validationResult } = require('express-validator');
const sanitizeHtml = require('sanitize-html');

// --- Konfigurasi LowDB ---
const file = path.join(__dirname, 'db.json');
const adapter = new JSONFile(file);
const db = new Low(adapter, { wishes: [] });

// --- Inisialisasi Aplikasi ---
const app = express();
const PORT = 3000;

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Middleware: Body parser untuk form data
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// --- KONFIGURASI MULTER ---
const storage = multer.diskStorage({
    destination: (req, file, cb) => { cb(null, 'public/uploads/'); },
    filename: (req, file, cb) => {
        const uniqueSuffix = Date.now() + '-' + nanoid(5);
        const ext = path.extname(file.originalname).toLowerCase();
        cb(null, file.fieldname + '-' + uniqueSuffix + ext);
    }
});

const upload = multer({
    storage: storage,
    limits: { fileSize: 1024 * 1024 }, 
    fileFilter: (req, file, cb) => {
        if (file.mimetype.startsWith('image/')) { cb(null, true); }
        else { cb(new Error('Tipe file tidak didukung! Hanya gambar yang diizinkan.'), false); }
    }
});

// --- FUNGSI SANITIZATION KUSTOM ---
const sanitizeInput = (input) => {
    return sanitizeHtml(String(input || ''), { allowedTags: [], allowedAttributes: {} });
};

// 1. ROUTE HOME
app.get('/', (req, res) => {
    res.render('form');
});

// 2. ROUTE CREATE (Memproses Formulir)
app.post('/create',
    upload.single('photo'),

    [
        body('recipient').trim().isLength({ min: 1 }).escape(),
        body('sender').trim().isLength({ min: 1 }).escape(),

        body('dob')
            .trim()
            .customSanitizer(value => value === '' ? null : value)
            .if(body('dob').notEmpty())
            .isISO8601()
            .withMessage('Format tanggal tidak valid.'),

        body('message').trim().isLength({ min: 1, max: 250 }).withMessage('Pesan harus kurang dari 250 karakter.'),

        body('theme').optional().isIn(['pink-default', 'blue-marine']),
    ],
    async (req, res) => {
        const errors = validationResult(req);

        if (!errors.isEmpty()) {
            if (req.file) { fs.unlink(req.file.path, (err) => { if (err) console.error('Gagal menghapus file setelah validasi gagal:', err); }); }
            return res.status(400).send(`<h1>Gagal Validasi/Upload!</h1><p>Silakan perbaiki: ${errors.array().map(e => e.msg).join(', ')}</p><a href="/">Kembali</a>`);
        }

        // --- Proses Penyimpanan Data ---
        const uniqueId = nanoid(10);

        const newWish = {
            id: uniqueId,
            recipient: sanitizeInput(req.body.recipient),
            sender: sanitizeInput(req.body.sender),
            message: sanitizeInput(req.body.message),
            dob: req.body.dob || null,
            photo: req.file ? '/uploads/' + req.file.filename : null,
            theme: req.body.theme || 'pink-default', 
            createdAt: new Date().toISOString()
        };

        await db.read();

        if (!db.data) {
            db.data = { wishes: [] };
        }
        if (!db.data.wishes || !Array.isArray(db.data.wishes)) {
            db.data.wishes = [];
            console.warn("LowDB: Properti 'wishes' tidak ditemukan atau bukan array, menginisialisasi ulang.");
        }

        db.data.wishes.push(newWish); 
        await db.write();

        res.redirect(`/${uniqueId}`);
    }
);

// 3. ROUTE WISH (Menampilkan Kartu Ucapan)
app.get('/:id', async (req, res) => {
    const cardId = req.params.id;
    await db.read();

    const wishes = db.data?.wishes || [];
    const wish = wishes.find(w => w.id === cardId);

    if (wish) {
        res.render('wish', { wish: wish });
    } else {
        res.status(404).send('<h1>404</h1><p>Kartu ucapan tidak ditemukan.</p><a href="/">Buat Kartu Baru</a>');
    }
});

// 4. ROUTE CLEANUP (Hapus Foto yang Tidak Digunakan)
app.get('/admin/cleanup', async (req, res) => {
    await db.read();

    const activeWishes = db.data?.wishes || [];

    const activePhotoPaths = new Set(activeWishes
        .map(w => w.photo)
        .filter(p => p !== null)
    );

    const uploadDir = path.join(__dirname, 'public/uploads');
    let filesRemoved = 0;

    fs.readdir(uploadDir, (err, files) => {
        if (err) {
            console.error("Gagal membaca direktori uploads:", err);
            return res.status(500).send("Gagal membaca direktori upload.");
        }
        files.forEach(file => {
            const filePath = path.join(uploadDir, file);
            const dbPath = '/uploads/' + file;

            if (!activePhotoPaths.has(dbPath) && fs.statSync(filePath).isFile()) {
                try {
                    fs.unlinkSync(filePath);
                    filesRemoved++;
                    console.log(`[CLEANUP] Menghapus file tidak terpakai: ${file}`);
                } catch (unlinkErr) {
                    console.error(`[CLEANUP] Gagal menghapus ${file}:`, unlinkErr);
                }
            }
        });

        res.send(`
            <h1>Cleanup Berhasil!</h1>
            <p>${filesRemoved} file foto yang tidak terpakai telah dihapus dari server.</p>
            <p>Total foto yang aktif (tersimpan di db): ${activePhotoPaths.size}</p>
            <a href="/">Kembali ke Formulir</a>
        `);
    });
});

// --- Mulai Server ---
db.read().then(() => {
    db.data = db.data || { wishes: [] };
    if (!db.data.wishes || !Array.isArray(db.data.wishes)) {
        db.data.wishes = [];
        db.write(); 
        console.warn("LowDB: Struktur file db.json diperbaiki dan diinisialisasi ulang.");
    }

    console.log("LowDB (JSON File) Terhubung Berhasil!");
    app.listen(PORT, () => {
        console.log(`Server berjalan di http://localhost:${PORT}`);
    });
}).catch(err => {
    console.error("Gagal menghubungkan ke LowDB:", err);
});
