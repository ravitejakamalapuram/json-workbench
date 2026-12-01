// JSONPath in the tree search (mockups q1 to q7). The tree imports the rest
// directly; it ships in the entry chunk with the tree, and only the query
// worker loads apart.
import type { DetailsSection } from "../../platform/types";
import { QueryResultsDetails } from "./QueryResults";

export const queryResultsDetails: DetailsSection = {
  id: "query-results",
  title: "Query results",
  views: ["tree"],
  Component: QueryResultsDetails,
};
