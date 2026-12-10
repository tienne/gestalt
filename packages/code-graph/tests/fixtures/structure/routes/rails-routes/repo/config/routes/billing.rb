resources :invoices, only: [:index, :show] do
  resources :payments, only: [:create]
end
