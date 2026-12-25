import type { CatalogEndpoint } from "@/data/console-catalog";
import { endpointErrors, responseFields } from "@/data/endpoint-reference";
import { ERROR_GUIDE } from "@/data/error-guide";

/** What the endpoint returns, and what to do about each error. */
export function EndpointReferenceTables({
  endpoint,
}: {
  endpoint: CatalogEndpoint;
}) {
  return (
    <>
      <section className="cx-card">
        <h2 className="cx-pg-h">Response trả về</h2>
        <div className="cx-tscroll">
          <table className="cx-tbl cx-tbl--ref">
            <thead>
              <tr>
                <th scope="col">Field</th>
                <th scope="col">Kiểu</th>
                <th scope="col">Ý nghĩa</th>
              </tr>
            </thead>
            <tbody>
              {responseFields(endpoint).map((row) => (
                <tr key={row.path}>
                  <td>
                    <code>{row.path}</code>
                  </td>
                  <td>
                    <code>{row.type}</code>
                  </td>
                  <td>{row.meaning}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="cx-card">
        <h2 className="cx-pg-h">Lỗi thường gặp</h2>
        <div className="cx-tscroll">
          <table className="cx-tbl cx-tbl--ref">
            <thead>
              <tr>
                <th scope="col">Mã</th>
                <th scope="col">Khi nào</th>
                <th scope="col">Cách xử lý</th>
              </tr>
            </thead>
            <tbody>
              {endpointErrors(endpoint).map((code) => (
                <tr key={code}>
                  <td>
                    <code>
                      {ERROR_GUIDE[code].status} {code}
                    </code>
                  </td>
                  <td>{ERROR_GUIDE[code].summary}</td>
                  <td>{ERROR_GUIDE[code].fix}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
