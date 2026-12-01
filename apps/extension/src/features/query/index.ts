// JSONPath in the tree search (mockups q1 to q7). The tree imports the rest
// directly; it ships in the entry chunk with the tree, and only the query
// worker loads apart.
import type { DetailsSection } from "../../platform/types";
import { QueryResultsDetails, QueryResultsTitle } from "./QueryResults";

export const queryResultsDetails: DetailsSection = {
  id: "query-results",
  title: "Query results",
  Title: QueryResultsTitle,
  // Mockup q1: the results are what the tree shows, so they lead.
  first: true,
  views: ["tree"],
  Component: QueryResultsDetails,
};
