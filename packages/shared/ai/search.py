import math
import re
from collections import Counter
from typing import List, Dict, Any

_SPLIT_IDENT_RE = re.compile(r'[A-Z]?[a-z]+|[A-Z]+(?=[A-Z]|$)|\d+')


def tokenize_code(text: str) -> List[str]:
    """Tokenize source identifiers and prose (camelCase, snake_case, paths) for search."""
    if not text:
        return []
    tokens: List[str] = []
    for raw in re.findall(r'[A-Za-z0-9_]+', text):
        low = raw.lower()
        if len(low) > 1:
            tokens.append(low)
        for part in raw.split("_"):
            if not part:
                continue
            for sub in _SPLIT_IDENT_RE.findall(part):
                sub_low = sub.lower()
                if len(sub_low) > 1 and sub_low != low:
                    tokens.append(sub_low)
    return tokens


def hybrid_code_search(
    query: str,
    documents: List[Dict[str, Any]],
    top_k: int = 8,
) -> List[Dict[str, Any]]:
    """
    Serverless-safe TF-IDF cosine + identifier-boost hybrid search over code documents.
    Each document dict may contain `name`, `path`, `type`, `snippet`, and arbitrary metadata.
    """
    q_tokens = tokenize_code(query)
    if not q_tokens or not documents:
        return []

    doc_tokens_list: List[List[str]] = []
    df: Counter = Counter()

    for doc in documents:
        # Weight symbol name & path tokens higher than body tokens
        name_toks = tokenize_code(str(doc.get("name", ""))) * 3
        path_toks = tokenize_code(str(doc.get("path", ""))) * 2
        body_toks = tokenize_code(str(doc.get("snippet", ""))[:2000])
        all_toks = name_toks + path_toks + body_toks
        doc_tokens_list.append(all_toks)
        for tok in set(all_toks):
            df[tok] += 1

    n_docs = len(documents)
    idf: Dict[str, float] = {
        tok: math.log((n_docs + 1) / (freq + 1)) + 1.0
        for tok, freq in df.items()
    }

    q_tf = Counter(q_tokens)
    q_weights = {t: (1.0 + math.log(c)) * idf.get(t, 1.0) for t, c in q_tf.items()}
    q_norm = math.sqrt(sum(w * w for w in q_weights.values())) or 1.0

    q_lower = query.strip().lower()
    scored: List[Dict[str, Any]] = []

    for doc, d_toks in zip(documents, doc_tokens_list):
        if not d_toks:
            continue
        d_tf = Counter(d_toks)
        dot = 0.0
        d_sq = 0.0
        for tok, cnt in d_tf.items():
            w = (1.0 + math.log(cnt)) * idf.get(tok, 1.0)
            d_sq += w * w
            if tok in q_weights:
                dot += w * q_weights[tok]
        d_norm = math.sqrt(d_sq) or 1.0
        score = dot / (q_norm * d_norm)

        name_lower = str(doc.get("name", "")).lower()
        if q_lower and q_lower == name_lower:
            score += 1.0
        elif q_lower and q_lower in name_lower:
            score += 0.35

        if score > 0.05:
            scored.append({"document": doc, "score": round(float(score), 4)})

    scored.sort(key=lambda x: x["score"], reverse=True)
    return scored[:top_k]


def semantic_search(
    query_embedding: List[float],
    document_embeddings: List[List[float]],
    documents: List[Any],
    top_k: int = 3,
) -> List[Any]:
    """Dense vector cosine similarity search (uses numpy/sklearn when available)."""
    if not document_embeddings:
        return []

    import numpy as np
    from sklearn.metrics.pairwise import cosine_similarity

    query_vec = np.array(query_embedding).reshape(1, -1)
    doc_vecs = np.array(document_embeddings)
    similarities = cosine_similarity(query_vec, doc_vecs)[0]
    top_indices = np.argsort(similarities)[::-1][:top_k]

    results = []
    for idx in top_indices:
        if similarities[idx] > 0.1:
            results.append({
                "document": documents[idx],
                "score": float(similarities[idx]),
            })
    return results
