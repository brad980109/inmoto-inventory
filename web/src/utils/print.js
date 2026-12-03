// 開新視窗列印單據（A4 格式），kind：sale / purchase / quote / custOrder / supplyOrder / transfer / receipt / payment
export function printDoc(kind, id) {
  window.open(`/print/${kind}/${id}`, '_blank', 'width=960,height=1100');
}

// 條碼標籤：printLabels({ purchase: id }) 或 printLabels({ product: id, qty })
export function printLabels(q){ window.open('/labels?' + new URLSearchParams(q), '_blank', 'width=1000,height=900'); }
