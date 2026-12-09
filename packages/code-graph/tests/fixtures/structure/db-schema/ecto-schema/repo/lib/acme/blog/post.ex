defmodule Acme.Blog.Post do
  use Ecto.Schema

  @primary_key {:uuid, :binary_id, autogenerate: true}
  @foreign_key_type :binary_id
  schema "posts" do
    field :title, :string
    field :body, :string
    belongs_to :author, Acme.Accounts.User, type: :id
    belongs_to :parent, Acme.Blog.Post, foreign_key: :parent_uuid, references: :uuid

    timestamps(updated_at: false)
  end
end

defmodule Acme.Blog.Draft do
  use Ecto.Schema

  embedded_schema do
    field :text, :string
  end
end
