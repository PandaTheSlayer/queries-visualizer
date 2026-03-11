import type { Dialect, Parser } from './types'
import { MySQLParser } from './mysql'
import { ClickHouseParser } from './clickhouse'
import { MongoDBParser } from './mongodb'

export function createParser(dialect: Dialect): Parser {
  switch (dialect) {
    case 'mysql':
      return new MySQLParser()
    case 'clickhouse':
      return new ClickHouseParser()
    case 'mongodb':
      return new MongoDBParser()
    default:
      throw new Error(`Unknown dialect: ${dialect}`)
  }
}
