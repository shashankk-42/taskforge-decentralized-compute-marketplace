const express = require('express');
const multer = require('multer');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static('patent-temp-fronted')); // Serve the working frontend

// Create necessary directories
const UPLOADS_DIR = path.join(__dirname, 'uploads');
const RESULTS_DIR = path.join(__dirname, 'results');
const DATA_FILE = path.join(__dirname, 'jobs.json');
const LENDERS_FILE = path.join(__dirname, 'lenders.json');
const WALLETS_FILE = path.join(__dirname, 'wallets.json');
const TRANSACTIONS_FILE = path.join(__dirname, 'transactions.json');

[UPLOADS_DIR, RESULTS_DIR].forEach(dir => {
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
});

// Initialize jobs database
if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, JSON.stringify({ jobs: [] }, null, 2));
}

// Initialize lenders database
if (!fs.existsSync(LENDERS_FILE)) {
    fs.writeFileSync(LENDERS_FILE, JSON.stringify({ lenders: [] }, null, 2));
}

// Initialize wallets database
if (!fs.existsSync(WALLETS_FILE)) {
    fs.writeFileSync(WALLETS_FILE, JSON.stringify({ wallets: [] }, null, 2));
}

// Initialize transactions database
if (!fs.existsSync(TRANSACTIONS_FILE)) {
    fs.writeFileSync(TRANSACTIONS_FILE, JSON.stringify({ transactions: [] }, null, 2));
}

// Helper functions
function readJobs() {
    const data = fs.readFileSync(DATA_FILE, 'utf8');
    return JSON.parse(data);
}

function writeJobs(data) {
    fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}

function readLenders() {
    const data = fs.readFileSync(LENDERS_FILE, 'utf8');
    return JSON.parse(data);
}

function writeLenders(data) {
    fs.writeFileSync(LENDERS_FILE, JSON.stringify(data, null, 2));
}

// Wallet helper functions
function readWallets() {
    const data = fs.readFileSync(WALLETS_FILE, 'utf8');
    return JSON.parse(data);
}

function writeWallets(data) {
    fs.writeFileSync(WALLETS_FILE, JSON.stringify(data, null, 2));
}

function readTransactions() {
    const data = fs.readFileSync(TRANSACTIONS_FILE, 'utf8');
    return JSON.parse(data);
}

function writeTransactions(data) {
    fs.writeFileSync(TRANSACTIONS_FILE, JSON.stringify(data, null, 2));
}

function getWallet(userId) {
    const data = readWallets();
    let wallet = data.wallets.find(w => w.userId === userId);

    if (!wallet) {
        // Create wallet if doesn't exist
        wallet = createWallet(userId);
    }

    return wallet;
}

function createWallet(userId, userType = 'borrower') {
    const wallet = {
        userId,
        userType,
        balance: userType === 'borrower' ? 500 : 0, // Give borrowers 500 free credits to start
        escrowBalance: 0,
        totalEarned: 0,
        totalSpent: 0,
        pendingWithdrawal: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
    };

    const data = readWallets();
    data.wallets.push(wallet);
    writeWallets(data);

    return wallet;
}

function updateWallet(wallet) {
    const data = readWallets();
    const index = data.wallets.findIndex(w => w.userId === wallet.userId);

    if (index !== -1) {
        wallet.updatedAt = new Date().toISOString();
        data.wallets[index] = wallet;
        writeWallets(data);
    }

    return wallet;
}

function createTransaction(transaction) {
    const txn = {
        id: `txn-${uuidv4()}`,
        ...transaction,
        createdAt: new Date().toISOString()
    };

    const data = readTransactions();
    data.transactions.push(txn);
    writeTransactions(data);

    return txn;
}

// Escrow helper functions
function lockCreditsInEscrow(borrowerId, amount, jobId) {
    const borrowerWallet = getWallet(borrowerId);

    // Check sufficient balance
    if (borrowerWallet.balance < amount) {
        throw new Error('Insufficient credits');
    }

    // Move credits to escrow
    borrowerWallet.balance -= amount;
    borrowerWallet.escrowBalance += amount;
    updateWallet(borrowerWallet);

    // Create transaction
    createTransaction({
        userId: borrowerId,
        type: 'escrow_lock',
        amount: -amount,
        jobId,
        status: 'locked',
        balanceBefore: borrowerWallet.balance + amount,
        balanceAfter: borrowerWallet.balance
    });

    return borrowerWallet;
}

function releaseEscrowToLender(borrowerId, lenderId, amount, jobId) {
    // Calculate split: 70% to lender, 30% to TaskForge
    const lenderShare = Math.floor(amount * 0.70); // 70% to lender
    const platformFee = amount - lenderShare;      // 30% to TaskForge

    // Remove from borrower escrow
    const borrowerWallet = getWallet(borrowerId);
    borrowerWallet.escrowBalance -= amount;
    borrowerWallet.totalSpent += amount;
    updateWallet(borrowerWallet);

    // Add lender's share (70%) to lender balance
    const lenderWallet = getWallet(lenderId);
    lenderWallet.balance += lenderShare;
    lenderWallet.totalEarned += lenderShare;
    updateWallet(lenderWallet);

    // Track TaskForge platform fees (30%)
    // In production, this would go to a TaskForge wallet
    console.log(`💰 Platform fee collected: ${platformFee} credits (30% of ${amount})`);

    // Create transactions
    createTransaction({
        userId: borrowerId,
        type: 'escrow_release',
        amount: -amount,
        jobId,
        status: 'completed',
        metadata: {
            totalAmount: amount,
            lenderShare: lenderShare,
            platformFee: platformFee
        }
    });

    createTransaction({
        userId: lenderId,
        type: 'job_payment',
        amount: lenderShare,
        jobId,
        status: 'completed',
        balanceBefore: lenderWallet.balance - lenderShare,
        balanceAfter: lenderWallet.balance,
        metadata: {
            totalJobCost: amount,
            platformFee: platformFee,
            lenderShare: lenderShare
        }
    });

    // Create platform fee transaction (for accounting)
    createTransaction({
        userId: 'taskforge-platform',
        type: 'platform_fee',
        amount: platformFee,
        jobId,
        status: 'completed',
        metadata: {
            totalJobCost: amount,
            feePercentage: 30,
            lenderId: lenderId,
            borrowerId: borrowerId
        }
    });

    return { borrowerWallet, lenderWallet, lenderShare, platformFee };
}

function refundEscrowToBorrower(borrowerId, amount, jobId) {
    const wallet = getWallet(borrowerId);
    wallet.escrowBalance -= amount;
    wallet.balance += amount;
    updateWallet(wallet);

    createTransaction({
        userId: borrowerId,
        type: 'escrow_refund',
        amount,
        jobId,
        status: 'completed',
        balanceBefore: wallet.balance - amount,
        balanceAfter: wallet.balance
    });

    return wallet;
}


// Configure multer for file uploads
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, UPLOADS_DIR);
    },
    filename: (req, file, cb) => {
        const jobId = req.body.jobId || uuidv4();
        cb(null, `${jobId}_${file.originalname}`);
    }
});

const upload = multer({
    storage: storage,
    fileFilter: (req, file, cb) => {
        if (path.extname(file.originalname) === '.zip') {
            cb(null, true);
        } else {
            cb(new Error('Only .zip files are allowed'));
        }
    }
});

// API Routes

// Serve home page at root
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'patent-temp-fronted', 'home.html'));
});

// Submit a new job (Borrower)
app.post('/api/jobs', upload.single('trainFile'), (req, res) => {
    try {
        const jobId = uuidv4();
        const { borrowerName, description, lenderId, borrowerId, estimatedMinutes } = req.body;

        if (!req.file) {
            return res.status(400).json({ error: 'No file uploaded' });
        }

        // Rename file to include jobId
        const oldPath = req.file.path;
        const newPath = path.join(UPLOADS_DIR, `${jobId}_train.zip`);
        fs.renameSync(oldPath, newPath);

        // Calculate job cost if lender is selected
        let pricing = null;
        let escrow = null;
        const actualBorrowerId = borrowerId || 'user-demo'; // Default borrower ID

        if (lenderId) {
            try {
                // Get lender pricing
                const lendersData = readLenders();
                const lender = lendersData.lenders.find(l => l.id === lenderId);

                if (lender && lender.pricing) {
                    const pricePerMinute = lender.pricing.perMinute || 5;
                    const minutes = parseInt(estimatedMinutes) || 10; // Default 10 minutes
                    const totalCost = pricePerMinute * minutes;

                    pricing = {
                        credits: totalCost,
                        estimatedMinutes: minutes,
                        pricePerMinute: pricePerMinute
                    };

                    // Lock credits in escrow
                    try {
                        lockCreditsInEscrow(actualBorrowerId, totalCost, jobId);
                        escrow = {
                            status: 'locked',
                            amount: totalCost,
                            lockedAt: new Date().toISOString(),
                            releasedAt: null
                        };
                    } catch (escrowError) {
                        // If escrow fails (insufficient credits), delete uploaded file and return error
                        fs.unlinkSync(newPath);
                        return res.status(400).json({
                            error: 'Insufficient credits',
                            required: totalCost,
                            message: `You need ${totalCost} credits but don't have enough. Please add credits to your wallet.`
                        });
                    }
                }
            } catch (pricingError) {
                console.error('Error calculating pricing:', pricingError);
                // Continue without pricing if there's an error
            }
        }

        const job = {
            id: jobId,
            borrowerId: actualBorrowerId,
            borrowerName: borrowerName || 'Anonymous',
            description: description || 'ML Training Job',
            status: 'pending',
            uploadedAt: new Date().toISOString(),
            trainFile: `${jobId}_train.zip`,
            lenderId: lenderId || null,
            acceptedAt: null,
            completedAt: null,
            estimatedTime: null,
            resultFile: null,
            lenderName: null,
            pricing: pricing,
            escrow: escrow
        };

        const data = readJobs();
        data.jobs.push(job);
        writeJobs(data);

        res.json({
            success: true,
            jobId: jobId,
            message: 'Job submitted successfully',
            job,
            creditsLocked: pricing ? pricing.credits : 0
        });
    } catch (error) {
        console.error('Error submitting job:', error);
        res.status(500).json({ error: 'Failed to submit job' });
    }
});

// Get all jobs or filter by status
app.get('/api/jobs', (req, res) => {
    try {
        const { status, borrowerId, lenderId } = req.query;
        const data = readJobs();
        let jobs = data.jobs;

        if (status) {
            jobs = jobs.filter(job => job.status === status);
        }
        if (borrowerId) {
            jobs = jobs.filter(job => job.borrowerId === borrowerId);
        }
        if (lenderId) {
            jobs = jobs.filter(job => job.lenderId === lenderId);
        }

        res.json({ jobs });
    } catch (error) {
        console.error('Error fetching jobs:', error);
        res.status(500).json({ error: 'Failed to fetch jobs' });
    }
});

// Get a specific job
app.get('/api/jobs/:id', (req, res) => {
    try {
        const { id } = req.params;
        const data = readJobs();
        const job = data.jobs.find(j => j.id === id);

        if (!job) {
            return res.status(404).json({ error: 'Job not found' });
        }

        res.json({ job });
    } catch (error) {
        console.error('Error fetching job:', error);
        res.status(500).json({ error: 'Failed to fetch job' });
    }
});

// Accept a job (Lender)
app.post('/api/jobs/:id/accept', (req, res) => {
    try {
        const { id } = req.params;
        const { lenderId, lenderName, estimatedTime } = req.body;

        const data = readJobs();
        const job = data.jobs.find(j => j.id === id);

        if (!job) {
            return res.status(404).json({ error: 'Job not found' });
        }

        if (job.status !== 'pending') {
            return res.status(400).json({ error: 'Job is not available' });
        }

        // Normalize legacy bad values like "undefined" / "null"
        const assignedLenderId =
            job.lenderId === 'undefined' || job.lenderId === 'null'
                ? null
                : job.lenderId;

        // Prevent stealing: If job is assigned to a specific lender, only they can accept it
        if (assignedLenderId && assignedLenderId !== lenderId) {
            return res.status(403).json({ error: 'Job is assigned to another lender' });
        }

        job.status = 'accepted';
        job.lenderId = lenderId || 'anonymous_lender';
        job.lenderName = lenderName || 'Anonymous Lender';
        job.acceptedAt = new Date().toISOString();
        job.estimatedTime = estimatedTime || 'Unknown';

        writeJobs(data);

        res.json({
            success: true,
            message: 'Job accepted successfully',
            job
        });
    } catch (error) {
        console.error('Error accepting job:', error);
        res.status(500).json({ error: 'Failed to accept job' });
    }
});

// Update job status (Lender)
app.patch('/api/jobs/:id/status', (req, res) => {
    try {
        const { id } = req.params;
        const { status } = req.body;

        const validStatuses = ['pending', 'accepted', 'processing', 'completed', 'failed'];
        if (!validStatuses.includes(status)) {
            return res.status(400).json({ error: 'Invalid status' });
        }

        const data = readJobs();
        const job = data.jobs.find(j => j.id === id);

        if (!job) {
            return res.status(404).json({ error: 'Job not found' });
        }

        job.status = status;
        writeJobs(data);

        res.json({
            success: true,
            message: 'Job status updated',
            job
        });
    } catch (error) {
        console.error('Error updating job status:', error);
        res.status(500).json({ error: 'Failed to update job status' });
    }
});

// Delete all failed jobs (maintenance/admin helper)
app.delete('/api/jobs/failed', (req, res) => {
    try {
        const data = readJobs();
        const beforeCount = data.jobs.length;
        const remainingJobs = data.jobs.filter(job => job.status !== 'failed');
        const deletedCount = beforeCount - remainingJobs.length;

        data.jobs = remainingJobs;
        writeJobs(data);

        res.json({
            success: true,
            deleted: deletedCount,
            remaining: remainingJobs.length
        });
    } catch (error) {
        console.error('Error deleting failed jobs:', error);
        res.status(500).json({ error: 'Failed to delete failed jobs' });
    }
});

// Download train.zip (Lender)
app.get('/api/jobs/:id/download', (req, res) => {
    try {
        const { id } = req.params;
        const data = readJobs();
        const job = data.jobs.find(j => j.id === id);

        if (!job) {
            return res.status(404).json({ error: 'Job not found' });
        }

        const filePath = path.join(UPLOADS_DIR, job.trainFile);

        if (!fs.existsSync(filePath)) {
            return res.status(404).json({ error: 'File not found' });
        }

        res.download(filePath, 'train.zip');
    } catch (error) {
        console.error('Error downloading file:', error);
        res.status(500).json({ error: 'Failed to download file' });
    }
});

// Upload result (Lender)
app.post('/api/jobs/:id/result', upload.single('resultFile'), (req, res) => {
    try {
        const { id } = req.params;

        if (!req.file) {
            return res.status(400).json({ error: 'No file uploaded' });
        }

        const data = readJobs();
        const job = data.jobs.find(j => j.id === id);

        if (!job) {
            return res.status(404).json({ error: 'Job not found' });
        }

        // Move file to results directory
        const oldPath = req.file.path;
        const newPath = path.join(RESULTS_DIR, `${id}_output.zip`);
        fs.renameSync(oldPath, newPath);

        job.status = 'completed';
        job.completedAt = new Date().toISOString();
        job.resultFile = `${id}_output.zip`;

        // Release escrow to lender if applicable
        if (job.escrow && job.escrow.status === 'locked' && job.pricing) {
            try {
                const { lenderShare, platformFee } = releaseEscrowToLender(
                    job.borrowerId,
                    job.lenderId,
                    job.pricing.credits,
                    job.id
                );
                job.escrow.status = 'released';
                job.escrow.releasedAt = new Date().toISOString();
                console.log(`✅ Payment processed: ${job.pricing.credits} credits total | Lender gets: ${lenderShare} (70%) | Platform fee: ${platformFee} (30%)`);
            } catch (escrowError) {
                console.error('Error releasing escrow:', escrowError);
                // Continue anyway - job is completed
            }
        }

        writeJobs(data);

        res.json({
            success: true,
            message: 'Result uploaded successfully',
            job,
            creditsReleased: job.pricing ? job.pricing.credits : 0
        });
    } catch (error) {
        console.error('Error uploading result:', error);
        res.status(500).json({ error: 'Failed to upload result' });
    }
});

// Download result (Borrower)
app.get('/api/jobs/:id/result', (req, res) => {
    try {
        const { id } = req.params;
        const data = readJobs();
        const job = data.jobs.find(j => j.id === id);

        if (!job) {
            return res.status(404).json({ error: 'Job not found' });
        }

        if (!job.resultFile) {
            return res.status(404).json({ error: 'Result not available yet' });
        }

        const filePath = path.join(RESULTS_DIR, job.resultFile);

        if (!fs.existsSync(filePath)) {
            return res.status(404).json({ error: 'Result file not found' });
        }

        res.download(filePath, 'output.zip');
    } catch (error) {
        console.error('Error downloading result:', error);
        res.status(500).json({ error: 'Failed to download result' });
    }
});

// ========================================
// MARKETPLACE API ENDPOINTS
// ========================================

// Get all lenders (marketplace listing with filters)
app.get('/api/marketplace', (req, res) => {
    try {
        const { gpu, vram_min, os, status, sort } = req.query;
        const data = readLenders();
        let lenders = data.lenders;

        // Apply filters
        if (gpu) {
            lenders = lenders.filter(l =>
                l.gpu.toLowerCase().includes(gpu.toLowerCase())
            );
        }
        if (vram_min) {
            lenders = lenders.filter(l => l.vram >= parseInt(vram_min));
        }
        if (os) {
            lenders = lenders.filter(l =>
                l.os.toLowerCase().includes(os.toLowerCase())
            );
        }
        if (status) {
            lenders = lenders.filter(l => l.status === status);
        }

        // Apply sorting
        if (sort === 'rating') {
            lenders.sort((a, b) => b.rating - a.rating);
        } else if (sort === 'speed') {
            lenders.sort((a, b) => a.vram - b.vram); // Higher VRAM = faster
        } else if (sort === 'jobs') {
            lenders.sort((a, b) => b.jobsCompleted - a.jobsCompleted);
        }

        res.json({ lenders, total: lenders.length });
    } catch (error) {
        console.error('Error fetching marketplace:', error);
        res.status(500).json({ error: 'Failed to fetch marketplace' });
    }
});

// Get specific lender details
app.get('/api/lenders/:id', (req, res) => {
    try {
        const { id } = req.params;
        const data = readLenders();
        const lender = data.lenders.find(l => l.id === id);

        if (!lender) {
            return res.status(404).json({ error: 'Lender not found' });
        }

        res.json({ lender });
    } catch (error) {
        console.error('Error fetching lender:', error);
        res.status(500).json({ error: 'Failed to fetch lender' });
    }
});

// Register new lender
app.post('/api/lenders/register', (req, res) => {
    try {
        const { name, email, gpu, vram, cpu, ram, os } = req.body;

        if (!name || !email || !gpu || !vram) {
            return res.status(400).json({ error: 'Missing required fields' });
        }

        const lender = {
            id: `lender-${uuidv4().slice(0, 8)}`,
            name,
            email,
            gpu,
            vram: parseInt(vram),
            cpu: cpu || 'Unknown',
            ram: parseInt(ram) || 16,
            os: os || 'Ubuntu 22.04',
            status: 'online',
            rating: 5.0,
            jobsCompleted: 0,
            avgCompletionTime: 'N/A',
            createdAt: new Date().toISOString()
        };

        const data = readLenders();
        data.lenders.push(lender);
        writeLenders(data);

        res.json({
            success: true,
            message: 'Lender registered successfully',
            lender
        });
    } catch (error) {
        console.error('Error registering lender:', error);
        res.status(500).json({ error: 'Failed to register lender' });
    }
});

// ========================================
// WALLET API ENDPOINTS
// ========================================

// Get wallet balance
app.get('/api/wallet/balance/:userId', (req, res) => {
    try {
        const { userId } = req.params;
        const wallet = getWallet(userId);

        res.json({
            userId: wallet.userId,
            balance: wallet.balance,
            escrowBalance: wallet.escrowBalance,
            availableBalance: wallet.balance,
            totalEarned: wallet.totalEarned,
            totalSpent: wallet.totalSpent
        });
    } catch (error) {
        console.error('Error fetching wallet balance:', error);
        res.status(500).json({ error: 'Failed to fetch wallet balance' });
    }
});

// Add credits (simulated purchase for MVP)
app.post('/api/wallet/add-credits', (req, res) => {
    try {
        const { userId, amount, paymentMethod } = req.body;

        if (!userId || !amount || amount <= 0) {
            return res.status(400).json({ error: 'Invalid request' });
        }

        const wallet = getWallet(userId);
        const oldBalance = wallet.balance;
        wallet.balance += parseInt(amount);
        updateWallet(wallet);

        const transaction = createTransaction({
            userId,
            type: 'credit_purchase',
            amount: parseInt(amount),
            status: 'completed',
            balanceBefore: oldBalance,
            balanceAfter: wallet.balance,
            metadata: {
                paymentMethod: paymentMethod || 'demo',
                paymentId: `pay_${uuidv4().slice(0, 8)}`
            }
        });

        res.json({
            success: true,
            newBalance: wallet.balance,
            transaction
        });
    } catch (error) {
        console.error('Error adding credits:', error);
        res.status(500).json({ error: 'Failed to add credits' });
    }
});

// Get transaction history
app.get('/api/wallet/transactions/:userId', (req, res) => {
    try {
        const { userId } = req.params;
        const data = readTransactions();
        const userTransactions = data.transactions
            .filter(t => t.userId === userId)
            .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

        res.json({
            transactions: userTransactions,
            total: userTransactions.length
        });
    } catch (error) {
        console.error('Error fetching transactions:', error);
        res.status(500).json({ error: 'Failed to fetch transactions' });
    }
});

// Request withdrawal (for lenders)
app.post('/api/wallet/withdraw', (req, res) => {
    try {
        const { userId, amount, upiId } = req.body;

        if (!userId || !amount || amount <= 0) {
            return res.status(400).json({ error: 'Invalid request' });
        }

        const wallet = getWallet(userId);

        if (wallet.balance < amount) {
            return res.status(400).json({
                error: 'Insufficient balance',
                available: wallet.balance,
                requested: amount
            });
        }

        // For MVP, just create a pending withdrawal transaction
        // In production, integrate with Razorpay Payouts
        const transaction = createTransaction({
            userId,
            type: 'withdrawal_request',
            amount: -amount,
            status: 'pending',
            balanceBefore: wallet.balance,
            balanceAfter: wallet.balance, // Don't deduct yet
            metadata: {
                upiId: upiId || 'not_provided',
                withdrawalId: `wd_${uuidv4().slice(0, 8)}`
            }
        });

        res.json({
            success: true,
            withdrawalId: transaction.metadata.withdrawalId,
            status: 'pending',
            message: 'Withdrawal request submitted. Processing within 24 hours.'
        });
    } catch (error) {
        console.error('Error processing withdrawal:', error);
        res.status(500).json({ error: 'Failed to process withdrawal' });
    }
});

// Health check endpoint for Render
app.get('/health', (req, res) => {
    res.json({
        status: 'healthy',
        uptime: process.uptime(),
        timestamp: new Date().toISOString(),
        environment: process.env.NODE_ENV || 'development'
    });
});

// Serve home.html for root route in production
if (process.env.NODE_ENV === 'production') {
    app.get('/', (req, res) => {
        res.sendFile(path.join(__dirname, 'patent-temp-fronted', 'home.html'));
    });
}

// Start server
app.listen(PORT, () => {
    console.log(`🚀 TaskForge server running on port ${PORT}`);
    console.log(`📍 Environment: ${process.env.NODE_ENV || 'development'}`);
    console.log(`🌐 Serving frontend from /patent-temp-fronted`);
});
