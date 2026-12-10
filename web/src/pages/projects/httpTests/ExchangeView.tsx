import type { HttpExchange } from "../../../../../src/apiTest/http/schema";
import { headerLines, prettyBody, requestText } from "./logic";

/** One call and its answer, as plain text: nothing from the server is ever drawn as HTML, and no link in it can be clicked. */
export function ExchangeView({ exchange, showRequest = false }: { exchange: HttpExchange; showRequest?: boolean }) {
  const r = exchange.response;
  return (
    <div className="rx-api-call">
      {showRequest && <div><b>Request sent</b><pre tabIndex={0}>{requestText(exchange.request)}</pre></div>}
      <div>
        <b>Response received</b>
        {r ? (
          <>
            <p className="hrow-meta" role="status">Status {r.status} · {exchange.ms} ms · {r.bytes} bytes</p>
            <details className="rx-api-fold">
              <summary>Headers of the answer ({r.headers.length})</summary>
              <pre tabIndex={0}>{headerLines(r.headers) || "(none)"}</pre>
            </details>
            <pre tabIndex={0}>{r.body === "" ? "(empty: the answer has no body)" : prettyBody(r.body)}</pre>
          </>
        ) : <pre tabIndex={0}>{exchange.error || "No answer came back."}</pre>}
      </div>
    </div>
  );
}
