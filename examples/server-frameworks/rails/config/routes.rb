Rails.application.routes.draw do
  root "orders#new"
  resources :orders, only: %i[index create update]
end
