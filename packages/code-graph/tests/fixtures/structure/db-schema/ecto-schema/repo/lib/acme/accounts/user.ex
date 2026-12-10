defmodule Acme.Accounts.User do
  use Ecto.Schema

  # 계정 테이블
  @schema_prefix "auth"
  schema "users" do
    field :email, :string
    field :name, :string, source: :full_name
    field :role, Ecto.Enum, values: [:admin, :member], default: :member
    field :password, :string, virtual: true
    has_many :posts, Acme.Blog.Post

    timestamps(type: :utc_datetime)
  end
end
