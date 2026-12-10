ActiveRecord::Schema[7.1].define(version: 2026_12_01_000000) do
  enable_extension "plpgsql"

  create_enum "order_status", ["pending", "paid", "shipped"]

  create_table "accounts", force: :cascade do |t|
    t.string "email", null: false
    t.string "name"
    t.timestamps
    t.index ["email"], name: "index_accounts_on_email", unique: true
  end

  create_table "orders", force: :cascade do |t|
    t.references "account", null: false, foreign_key: true
    t.decimal "total", precision: 10, scale: 2, default: "0.0"
    t.enum "status", enum_type: "order_status", default: "pending", null: false
    t.references "billable", polymorphic: true
    t.timestamps
  end

  create_table "settings", id: false, force: :cascade do |t|
    t.string "key", null: false
    t.text "value"
  end

  add_foreign_key "orders", "accounts", on_delete: :cascade
end
