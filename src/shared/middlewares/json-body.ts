import express, { type RequestHandler } from "express";
import { ValidationError } from "../errors/app-error.js";

const parseJson = express.json({ limit: "100kb" });

// A body that cannot be read is a mistake of who sent it, not a failure of the API.
export const jsonBody: RequestHandler = (request, response, next) => {
  parseJson(request, response, (error) => {
    if (!error) return next();
    next(
      new ValidationError([
        { field: "body", message: "Tiene que ser un JSON válido, de 100 KB como máximo" },
      ]),
    );
  });
};
