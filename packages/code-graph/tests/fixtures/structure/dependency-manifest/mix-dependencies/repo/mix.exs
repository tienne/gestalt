defmodule Acme.MixProject do
  use Mix.Project

  def project do
    [
      app: :acme,
      version: "0.1.0",
      deps: deps()
    ]
  end

  # 의존 목록
  defp deps do
    [
      {:phoenix, "~> 1.7.12"},
      {:ecto_sql, "~> 3.11"},
      {:credo, "~> 1.7", only: [:dev, :test], runtime: false}
    ]
  end
end
