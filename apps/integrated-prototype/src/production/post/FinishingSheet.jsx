import React from 'react';

export default function FinishingSheet({sheet}) {
  return <div className="pp-sheet" role="region" aria-label="配布用Excelの表" tabIndex={0}>
    <table><caption>{sheet.title}</caption>
      <thead><tr>{[0, 4, 8].map(col => <th key={col} colSpan={4} scope="colgroup">
        {sheet.rows[0][col].slice(0, 7).replace('-', '年')}月
      </th>)}</tr><tr>{sheet.columns.map(column => <th key={column.key} scope="col">{column.label}</th>)}</tr></thead>
      <tbody>{sheet.rows.map((row, i) => <tr key={i}>{row.map((cell, j) =>
        <td key={j}>{j % 4 === 0 && cell ? Number(cell.slice(8)) : cell}</td>)}</tr>)}</tbody>
    </table>
  </div>;
}
