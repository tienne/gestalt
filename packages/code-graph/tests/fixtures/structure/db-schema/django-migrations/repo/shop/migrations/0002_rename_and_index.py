from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("shop", "0001_initial")]

    operations = [
        migrations.RenameField(model_name="product", old_name="title", new_name="name"),
        migrations.RemoveField(model_name="product", name="note"),
        migrations.AddField(
            model_name="product",
            name="sku",
            field=models.CharField(default="", max_length=32),
        ),
        migrations.AddIndex(
            model_name="product",
            index=models.Index(fields=["sku"], name="shop_sku_idx"),
        ),
    ]
