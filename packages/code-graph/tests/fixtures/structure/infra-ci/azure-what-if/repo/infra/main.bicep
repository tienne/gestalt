param location string = resourceGroup().location

resource plan 'Microsoft.Web/serverfarms@2023-01-01' = {
  name: 'plan-shop'
  location: location
  sku: { name: 'B1' }
}
