import type { Dialect } from '../parsers/types'

export const demoQueries: Record<Dialect, string> = {
  mysql: `-- Complex MySQL query with CTEs, JOINs, window functions, and subqueries
WITH ranked_orders AS (
  SELECT
    o.id AS order_id,
    o.customer_id,
    o.total_amount,
    o.created_at,
    ROW_NUMBER() OVER (
      PARTITION BY o.customer_id
      ORDER BY o.total_amount DESC
    ) AS amount_rank
  FROM orders o
  WHERE o.status = 'completed'
    AND o.created_at >= '2024-01-01'
)
SELECT
  c.name AS customer_name,
  c.email,
  d.department_name,
  ro.order_id,
  ro.total_amount,
  ro.amount_rank,
  COUNT(*) OVER () AS total_rows,
  p.product_name,
  cat.category_name
FROM ranked_orders ro
INNER JOIN customers c ON c.id = ro.customer_id
LEFT JOIN departments d ON d.id = c.department_id
INNER JOIN order_items oi ON oi.order_id = ro.order_id
INNER JOIN products p ON p.id = oi.product_id
CROSS JOIN (
  SELECT category_name FROM categories WHERE active = 1
) cat
WHERE ro.amount_rank <= 3
  AND c.country IN ('US', 'CA', 'UK')
GROUP BY c.id, ro.order_id
HAVING COUNT(oi.id) > 2
ORDER BY ro.total_amount DESC
LIMIT 100;`,

  clickhouse: `-- ClickHouse analytics query with CH-specific functions
WITH weekly_stats AS (
  SELECT
    toStartOfWeek(event_date) AS week,
    user_id,
    countIf(event_type = 'purchase') AS purchases,
    sumIf(amount, event_type = 'purchase') AS revenue,
    groupArray(event_type) AS event_types,
    quantile(0.95)(response_time) AS p95_response
  FROM events
  WHERE event_date >= today() - INTERVAL 90 DAY
    AND project_id = 42
  GROUP BY week, user_id
)
SELECT
  ws.week,
  COUNT(DISTINCT ws.user_id) AS active_users,
  SUM(ws.purchases) AS total_purchases,
  SUM(ws.revenue) AS total_revenue,
  AVG(ws.p95_response) AS avg_p95,
  dateDiff('day', ws.week, today()) AS days_ago
FROM weekly_stats ws
INNER JOIN users u ON u.id = ws.user_id
LEFT JOIN user_segments s ON s.user_id = u.id
WHERE u.is_active = 1
GROUP BY ws.week
HAVING total_purchases > 0
ORDER BY ws.week DESC
LIMIT 52;`,

  mongodb: `[
  {
    "$match": {
      "status": "active",
      "createdAt": { "$gte": { "$date": "2024-01-01" } },
      "score": { "$gte": 50 }
    }
  },
  {
    "$lookup": {
      "from": "departments",
      "let": { "deptId": "$departmentId" },
      "pipeline": [
        { "$match": { "$expr": { "$eq": ["$_id", "$$deptId"] } } },
        { "$project": { "name": 1, "budget": 1 } }
      ],
      "as": "department"
    }
  },
  { "$unwind": "$department" },
  {
    "$addFields": {
      "performanceLevel": {
        "$switch": {
          "branches": [
            { "case": { "$gte": ["$score", 90] }, "then": "excellent" },
            { "case": { "$gte": ["$score", 70] }, "then": "good" },
            { "case": { "$gte": ["$score", 50] }, "then": "average" }
          ],
          "default": "below_average"
        }
      },
      "fullName": { "$concat": ["$firstName", " ", "$lastName"] }
    }
  },
  {
    "$facet": {
      "byDepartment": [
        { "$group": {
            "_id": "$department.name",
            "avgScore": { "$avg": "$score" },
            "count": { "$sum": 1 },
            "topPerformer": { "$max": "$score" }
          }
        },
        { "$sort": { "avgScore": -1 } }
      ],
      "byPerformance": [
        { "$group": {
            "_id": "$performanceLevel",
            "count": { "$sum": 1 },
            "avgScore": { "$avg": "$score" }
          }
        }
      ],
      "summary": [
        { "$group": {
            "_id": null,
            "totalEmployees": { "$sum": 1 },
            "avgScore": { "$avg": "$score" },
            "maxScore": { "$max": "$score" },
            "minScore": { "$min": "$score" }
          }
        }
      ]
    }
  }
]`,
}
