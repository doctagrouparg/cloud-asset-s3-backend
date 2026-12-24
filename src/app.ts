import express from "express";

// Builds the API without opening a port, so that the tests can use it too.
export const createApp = () => {
  const app = express();

  return app;
};
