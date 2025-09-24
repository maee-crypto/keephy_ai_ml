const express = require('express');
const mongoose = require('mongoose');
const pino = require('pino');
const pinoHttp = require('pino-http');
const helmet = require('helmet');
const cors = require('cors');
const Sentiment = require('sentiment');

const logger = pino({ level: 'info' });
const app = express();

// Middleware
app.use(helmet());
app.use(cors());
app.use(express.json());
app.use(pinoHttp({ logger }));

// Sentiment analysis
const sentiment = new Sentiment();

// MongoDB connection
const MONGO_URL = process.env.MONGO_URL || 'mongodb://localhost:27017/keephy_ai_ml';
mongoose.connect(MONGO_URL);

// Models
const InsightSchema = new mongoose.Schema({
  tenantId: String,
  businessId: String,
  type: { type: String, enum: ['sentiment', 'topic', 'prediction', 'recommendation'] },
  data: mongoose.Schema.Types.Mixed,
  confidence: Number,
  createdAt: { type: Date, default: Date.now }
});

const PredictionSchema = new mongoose.Schema({
  tenantId: String,
  businessId: String,
  metric: String,
  predictedValue: Number,
  confidence: Number,
  timeframe: String,
  factors: [String],
  createdAt: { type: Date, default: Date.now }
});

const Insight = mongoose.model('Insight', InsightSchema);
const Prediction = mongoose.model('Prediction', PredictionSchema);

// Routes
app.get('/health', (req, res) => {
  res.json({ status: 'healthy', service: 'ai-ml-service' });
});

app.get('/ready', async (req, res) => {
  try {
    await mongoose.connection.db.admin().ping();
    res.json({ status: 'ready', service: 'ai-ml-service' });
  } catch (error) {
    res.status(503).json({ status: 'not ready', error: error.message });
  }
});

// Sentiment analysis endpoint
app.post('/analyze/sentiment', async (req, res) => {
  try {
    const { text, tenantId, businessId } = req.body;
    
    const result = sentiment.analyze(text);
    
    const insight = new Insight({
      tenantId,
      businessId,
      type: 'sentiment',
      data: {
        text,
        score: result.score,
        positive: result.positive,
        negative: result.negative,
        calculation: result.calculation
      },
      confidence: Math.abs(result.score) / 10
    });
    
    await insight.save();
    
    res.json({
      sentiment: result.score > 0 ? 'positive' : result.score < 0 ? 'negative' : 'neutral',
      score: result.score,
      confidence: insight.confidence,
      insightId: insight._id
    });
  } catch (error) {
    logger.error('Sentiment analysis error:', error);
    res.status(500).json({ error: 'Analysis failed' });
  }
});

// Topic clustering
app.post('/analyze/topics', async (req, res) => {
  try {
    const { submissions, tenantId, businessId } = req.body;
    
    // Simple topic extraction based on keywords
    const topics = extractTopics(submissions);
    
    const insight = new Insight({
      tenantId,
      businessId,
      type: 'topic',
      data: {
        topics,
        submissionCount: submissions.length
      },
      confidence: 0.8
    });
    
    await insight.save();
    
    res.json({
      topics,
      insightId: insight._id
    });
  } catch (error) {
    logger.error('Topic analysis error:', error);
    res.status(500).json({ error: 'Topic analysis failed' });
  }
});

// Predictive analytics
app.post('/predict/metrics', async (req, res) => {
  try {
    const { tenantId, businessId, metric, historicalData } = req.body;
    
    // Simple linear regression prediction
    const prediction = predictMetric(historicalData);
    
    const predictionDoc = new Prediction({
      tenantId,
      businessId,
      metric,
      predictedValue: prediction.value,
      confidence: prediction.confidence,
      timeframe: '30d',
      factors: ['historical_trend', 'seasonality', 'recent_performance']
    });
    
    await predictionDoc.save();
    
    res.json({
      metric,
      predictedValue: prediction.value,
      confidence: prediction.confidence,
      factors: predictionDoc.factors,
      predictionId: predictionDoc._id
    });
  } catch (error) {
    logger.error('Prediction error:', error);
    res.status(500).json({ error: 'Prediction failed' });
  }
});

// Auto-generated insights
app.get('/insights/:tenantId', async (req, res) => {
  try {
    const { tenantId } = req.params;
    const { businessId, type, limit = 10 } = req.query;
    
    const query = { tenantId };
    if (businessId) query.businessId = businessId;
    if (type) query.type = type;
    
    const insights = await Insight.find(query)
      .sort({ createdAt: -1 })
      .limit(parseInt(limit));
    
    res.json({ insights });
  } catch (error) {
    logger.error('Insights fetch error:', error);
    res.status(500).json({ error: 'Failed to fetch insights' });
  }
});

// Helper functions
function extractTopics(submissions) {
  const keywords = {};
  submissions.forEach(sub => {
    if (sub.comment) {
      const words = sub.comment.toLowerCase().split(/\W+/);
      words.forEach(word => {
        if (word.length > 3) {
          keywords[word] = (keywords[word] || 0) + 1;
        }
      });
    }
  });
  
  return Object.entries(keywords)
    .sort(([,a], [,b]) => b - a)
    .slice(0, 10)
    .map(([word, count]) => ({ word, count }));
}

function predictMetric(data) {
  if (data.length < 2) {
    return { value: 0, confidence: 0 };
  }
  
  // Simple linear trend
  const n = data.length;
  const sumX = data.reduce((sum, _, i) => sum + i, 0);
  const sumY = data.reduce((sum, val) => sum + val, 0);
  const sumXY = data.reduce((sum, val, i) => sum + i * val, 0);
  const sumXX = data.reduce((sum, _, i) => sum + i * i, 0);
  
  const slope = (n * sumXY - sumX * sumY) / (n * sumXX - sumX * sumX);
  const intercept = (sumY - slope * sumX) / n;
  
  const nextValue = slope * n + intercept;
  const confidence = Math.max(0, Math.min(1, 1 - Math.abs(slope) / 10));
  
  return { value: Math.round(nextValue * 100) / 100, confidence };
}

const PORT = process.env.PORT || 3015;
app.listen(PORT, () => {
  logger.info(`AI/ML service running on port ${PORT}`);
});
