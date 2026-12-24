import express from "express";
import { MongoClient } from 'mongodb';
const app = express();
const port = process.env.PORT || 5000;

// Middleware
app.use(express.json());
app.use(cors());
const client = new MongoClient("mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASSWORD}@cluster0.2wxej3g.mongodb.net/");
app.get("/", (req, res) => {
  res.send("kishihaat-server is running");
});

app.listen(port, () => {
  console.log(`kishihaat-server is running on port ${port}`);
});