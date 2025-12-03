# 🚀 TaskForge Deployment Guide - Render.com

This guide will walk you through deploying TaskForge to Render.com, a modern cloud platform that makes deployment simple and free for small projects.

---

## 📋 Prerequisites

Before deploying, ensure you have:

1. ✅ A GitHub account
2. ✅ Your TaskForge code pushed to a GitHub repository
3. ✅ A Render.com account (free tier available)
4. ✅ All code tested locally and working

---

## 🎯 Step-by-Step Deployment

### Step 1: Prepare Your Repository

1. **Initialize Git (if not already done)**
```bash
cd c:\Users\SHASHANK KAKAD\Documents\projects\taskforge
git init
```

2. **Create .gitignore file**
```bash
# Create .gitignore to exclude unnecessary files
echo "node_modules/" > .gitignore
echo "uploads/*.zip" >> .gitignore
echo "results/*.zip" >> .gitignore
echo ".env" >> .gitignore
```

3. **Commit your code**
```bash
git add .
git commit -m "Initial commit - TaskForge ready for deployment"
```

4. **Push to GitHub**
```bash
# Create a new repository on GitHub first, then:
git remote add origin https://github.com/YOUR_USERNAME/taskforge.git
git branch -M main
git push -u origin main
```

---

### Step 2: Create Render Account

1. Go to [https://render.com](https://render.com)
2. Click "Get Started for Free"
3. Sign up with your GitHub account (recommended)
4. Verify your email address

---

### Step 3: Create a New Web Service

1. **From Render Dashboard:**
   - Click "New +" button
   - Select "Web Service"

2. **Connect Repository:**
   - Select "Connect a repository"
   - Authorize Render to access your GitHub
   - Find and select your `taskforge` repository
   - Click "Connect"

3. **Configure Service:**
   ```
   Name: taskforge
   Region: Choose closest to you (e.g., Singapore for India)
   Branch: main
   Root Directory: (leave blank)
   Runtime: Node
   Build Command: npm install
   Start Command: node server.js
   ```

4. **Select Plan:**
   - Choose "Free" plan (0$/month)
   - Note: Free tier sleeps after 15 minutes of inactivity

---

### Step 4: Configure Environment Variables

In the Render dashboard, add these environment variables:

```
PORT=3000
NODE_ENV=production
```

---

### Step 5: Deploy

1. Click "Create Web Service"
2. Render will automatically:
   - Clone your repository
   - Install dependencies (`npm install`)
   - Start your server (`node server.js`)
3. Wait for deployment (usually 2-5 minutes)
4. You'll get a URL like: `https://taskforge.onrender.com`

---

## 🔧 Important Configuration Changes

### Update server.js for Production

Add this near the top of `server.js`:

```javascript
// Serve static files from patent-temp-fronted
app.use(express.static(path.join(__dirname, 'patent-temp-fronted')));

// Add this for production
if (process.env.NODE_ENV === 'production') {
    // Serve index.html for root route
    app.get('/', (req, res) => {
        res.sendFile(path.join(__dirname, 'patent-temp-fronted', 'home.html'));
    });
}
```

### Update Frontend API URLs

In all your HTML files, update the API URL:

**Before (local):**
```javascript
const API_URL = 'http://localhost:3000/api';
```

**After (production):**
```javascript
const API_URL = window.location.origin + '/api';
// Or use environment variable
const API_URL = process.env.TASKFORGE_API_URL || window.location.origin + '/api';
```

---

## 📁 File Persistence Issue

⚠️ **Important:** Render's free tier uses ephemeral storage. Your JSON files will reset on every deployment or restart.

### Solutions:

#### Option 1: Use Render Disk (Paid)
- Add persistent disk storage ($0.25/GB/month)
- Minimum 1GB required

#### Option 2: Use External Database (Recommended)
- **MongoDB Atlas** (Free tier: 512MB)
- **PostgreSQL on Render** (Free tier available)
- **Supabase** (Free tier: 500MB)

#### Option 3: Keep JSON for MVP (Temporary)
- Accept that data resets on deployment
- Good for demo/testing purposes
- Plan migration to database later

---

## 🗄️ Quick Database Migration (MongoDB Atlas)

If you want persistent data, here's a quick MongoDB setup:

### 1. Create MongoDB Atlas Account
```
1. Go to https://www.mongodb.com/cloud/atlas
2. Sign up for free
3. Create a free cluster (M0 Sandbox)
4. Create database user and password
5. Whitelist IP: 0.0.0.0/0 (allow from anywhere)
6. Get connection string
```

### 2. Install MongoDB Driver
```bash
npm install mongodb
```

### 3. Update server.js
```javascript
const { MongoClient } = require('mongodb');

const MONGO_URI = process.env.MONGO_URI || 'your-connection-string';
const client = new MongoClient(MONGO_URI);

// Replace JSON file operations with MongoDB queries
```

### 4. Add Environment Variable in Render
```
MONGO_URI=mongodb+srv://username:password@cluster.mongodb.net/taskforge
```

---

## 🌐 Custom Domain (Optional)

### Using Render's Free Domain
Your app will be at: `https://taskforge.onrender.com`

### Using Custom Domain
1. Buy domain from Namecheap, GoDaddy, etc.
2. In Render dashboard:
   - Go to Settings → Custom Domains
   - Add your domain
   - Update DNS records as instructed

---

## 🔒 Security Considerations

### 1. Add CORS Configuration
```javascript
const cors = require('cors');

app.use(cors({
    origin: process.env.FRONTEND_URL || '*',
    credentials: true
}));
```

### 2. Add Rate Limiting
```bash
npm install express-rate-limit
```

```javascript
const rateLimit = require('express-rate-limit');

const limiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 100 // limit each IP to 100 requests per windowMs
});

app.use('/api/', limiter);
```

### 3. Add Helmet for Security Headers
```bash
npm install helmet
```

```javascript
const helmet = require('helmet');
app.use(helmet());
```

---

## 📊 Monitoring Your Deployment

### Render Dashboard
- View logs in real-time
- Monitor CPU and memory usage
- Check deployment history
- View metrics

### Health Check Endpoint
Add to `server.js`:
```javascript
app.get('/health', (req, res) => {
    res.json({
        status: 'healthy',
        uptime: process.uptime(),
        timestamp: new Date().toISOString()
    });
});
```

---

## 🐛 Troubleshooting

### Issue: App Not Starting
**Solution:**
- Check Render logs for errors
- Verify `package.json` has correct start script
- Ensure all dependencies are in `package.json`

### Issue: Files Not Uploading
**Solution:**
- Check file size limits
- Verify `uploads/` and `results/` directories exist
- Consider using cloud storage (AWS S3, Cloudinary)

### Issue: API Calls Failing
**Solution:**
- Update frontend API URLs to production URL
- Check CORS configuration
- Verify environment variables are set

### Issue: App Sleeping (Free Tier)
**Solution:**
- Free tier sleeps after 15 min inactivity
- Upgrade to paid plan ($7/month) for always-on
- Or use a ping service to keep it awake

---

## 💰 Cost Breakdown

### Free Tier
- ✅ 750 hours/month (enough for 1 service)
- ✅ Automatic SSL
- ✅ Custom domains
- ❌ Sleeps after 15 min inactivity
- ❌ Ephemeral storage

### Starter Plan ($7/month)
- ✅ Always-on
- ✅ More resources
- ✅ Faster builds
- ✅ Can add persistent disk

### Persistent Disk
- $0.25/GB/month
- Minimum 1GB

---

## 🚀 Quick Deploy Checklist

- [ ] Code pushed to GitHub
- [ ] `.gitignore` configured
- [ ] Render account created
- [ ] Web service created and connected
- [ ] Environment variables set
- [ ] Frontend API URLs updated
- [ ] Deployment successful
- [ ] Test all features on production URL
- [ ] Share URL with users!

---

## 📱 Post-Deployment

### 1. Test Everything
```
✓ Home page loads
✓ Marketplace shows GPUs
✓ Job submission works
✓ Wallet displays correctly
✓ File uploads/downloads work
✓ Lender dashboard functions
```

### 2. Share Your App
```
Production URL: https://taskforge.onrender.com
API Endpoint: https://taskforge.onrender.com/api
```

### 3. Monitor Performance
- Check Render dashboard daily
- Review error logs
- Monitor response times
- Track user activity

---

## 🔄 Updating Your Deployment

### Automatic Deployment
Render automatically deploys when you push to GitHub:

```bash
# Make changes locally
git add .
git commit -m "Update feature X"
git push origin main

# Render automatically detects and deploys!
```

### Manual Deployment
From Render dashboard:
1. Go to your service
2. Click "Manual Deploy"
3. Select branch
4. Click "Deploy"

---

## 🎓 Next Steps

1. **Add Authentication**
   - Implement JWT-based auth
   - Add user registration/login

2. **Migrate to Database**
   - Set up MongoDB Atlas
   - Migrate JSON data to collections

3. **Add Payment Gateway**
   - Integrate Razorpay
   - Enable real credit purchases

4. **Optimize Performance**
   - Add Redis caching
   - Implement CDN for static files

5. **Scale Up**
   - Upgrade to paid plan
   - Add load balancing
   - Implement auto-scaling

---

## 📞 Support

- **Render Docs:** https://render.com/docs
- **Render Community:** https://community.render.com
- **TaskForge Issues:** [Your GitHub Issues Page]

---

**Congratulations! 🎉 Your TaskForge app is now live on the internet!**

Share your URL and let the world use your GPU marketplace! 🚀
